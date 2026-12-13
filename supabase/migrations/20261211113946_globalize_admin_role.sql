-- Globalize the admin role for the single-workspace deployment.
--
-- The EMR is no longer org-scoped from the user's perspective: there is exactly
-- one active organization row, retained only as the physical partition key that
-- existing tables/FKs require. Admin authority must not depend on
-- profiles.active_org_id: is_admin() now resolves role assignments in the sole
-- workspace directly. Verified + not-disabled remains required everywhere.
-- Creating/archiving additional organizations is disabled. Historical rows,
-- record entitlements, folder passwords, unlock sessions, and audit history are
-- preserved unchanged.

begin;

set local search_path = public, extensions;

do $$
begin
  if (select count(*) from public.organizations where status = 'active') <> 1 then
    raise exception 'SINGLE_WORKSPACE_REQUIRED' using errcode = 'P0001';
  end if;
end;
$$;

-- The sole active workspace. Returns null unless exactly one active org exists,
-- so a degenerate multi-org state fails closed instead of picking a tenant.
create or replace function public.workspace_org_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id
    from (
      select id from public.organizations where status = 'active' order by created_at limit 2
    ) active_orgs
   where (select count(*) from public.organizations where status = 'active') = 1;
$$;

revoke execute on function public.workspace_org_id() from public, anon, authenticated;

-- Compatibility accessor for existing RLS/RPC bodies: the caller's workspace is
-- the sole active org, provided the caller is a verified, enabled profile.
-- It no longer depends on profiles.active_org_id or membership rows.
create or replace function public.current_org_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (
      select 1 from public.profiles
       where id = auth.uid() and verified and disabled_at is null
    ) then public.workspace_org_id()
    else null
  end;
$$;

create or replace function public.is_active_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.profiles p
      join public.org_memberships m
        on m.user_id = p.id and m.org_id = public.workspace_org_id() and m.status = 'active'
      join public.organizations o
        on o.id = m.org_id and o.status = 'active'
     where p.id = auth.uid() and p.verified and p.disabled_at is null
  );
$$;

create or replace function public.current_role_keys()
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct k), '{}'::text[])
  from (
    select ri.role_key as k
      from public.role_assignments ra
      join public.org_role_instances ri on ri.id = ra.role_instance_id and ri.status = 'active'
      join public.org_memberships m     on m.id = ra.membership_id and m.status = 'active'
     where ra.org_id = public.workspace_org_id()
       and m.user_id = auth.uid()
       and ra.revoked_at is null
       and exists (
         select 1 from public.profiles p
          where p.id = auth.uid() and p.verified and p.disabled_at is null
       )
    union
    select 'admin'
     where exists (
       select 1 from public.organizations o
        where o.id = public.workspace_org_id()
          and o.owner_user_id = auth.uid()
          and o.status = 'active'
          and exists (
            select 1 from public.profiles p
             where p.id = auth.uid() and p.verified and p.disabled_at is null
          )
     )
  ) role_set;
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select 'admin' = any (public.current_role_keys());
$$;

create or replace function public.is_org_owner(p_org uuid default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.organizations o
    where o.id = coalesce(p_org, public.workspace_org_id())
      and o.owner_user_id = auth.uid()
      and o.status = 'active'
      and exists (
        select 1 from public.profiles p
         where p.id = auth.uid() and p.verified and p.disabled_at is null
      )
  );
$$;

create or replace function public.sync_legacy_profile(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org  uuid := public.workspace_org_id();
  v_role text;
begin
  select ri.role_key into v_role
    from public.role_assignments ra
    join public.org_role_instances ri on ri.id = ra.role_instance_id
    join public.org_memberships m     on m.id = ra.membership_id
   where m.user_id = p_user and m.org_id = v_org and ra.revoked_at is null
   order by ri.slot_no
   limit 1;

  perform set_config('app.identity_privileged', 'on', true);
  update public.profiles
     set org_id = v_org,
         active_org_id = v_org,
         role   = coalesce(v_role, role)
   where id = p_user;
  perform set_config('app.identity_privileged', 'off', true);
end;
$$;

-- Legacy profile-column admin RPCs: target lookup is by user id only (the
-- workspace is singular), and the last-admin guard counts globally.
create or replace function public.set_profile_role(p_user_id uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target public.profiles%rowtype;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.is_valid_role(p_role) then
    raise exception 'INVALID_ROLE' using errcode = 'P0001';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'CANNOT_CHANGE_OWN_ROLE' using errcode = '42501';
  end if;

  select * into v_target from public.profiles where id = p_user_id;
  if not found then
    raise exception 'PROFILE_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_target.role = 'admin' and p_role <> 'admin'
     and v_target.verified and v_target.disabled_at is null then
    if (select count(*) from public.profiles
         where role = 'admin' and verified and disabled_at is null) <= 1 then
      raise exception 'LAST_ADMIN' using errcode = 'P0001';
    end if;
  end if;

  perform set_config('app.identity_privileged', 'on', true);
  update public.profiles set role = p_role where id = p_user_id;
  perform set_config('app.identity_privileged', 'off', true);

  perform public.append_audit('update', 'profile', p_user_id::text,
    jsonb_build_object('from_role', v_target.role, 'to_role', p_role)::text);
end;
$$;

create or replace function public.set_profile_access(p_user_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org    uuid := public.workspace_org_id();
  v_target public.profiles%rowtype;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() and not p_active then
    raise exception 'CANNOT_DISABLE_SELF' using errcode = '42501';
  end if;

  select * into v_target from public.profiles where id = p_user_id;
  if not found then
    raise exception 'PROFILE_NOT_FOUND' using errcode = 'P0001';
  end if;

  if not p_active and v_target.role = 'admin' and v_target.verified and v_target.disabled_at is null then
    if (select count(*) from public.profiles
         where role = 'admin' and verified and disabled_at is null) <= 1 then
      raise exception 'LAST_ADMIN' using errcode = 'P0001';
    end if;
  end if;

  perform set_config('app.identity_privileged', 'on', true);
  update public.profiles
     set verified = case when p_active then true else verified end,
         disabled_at = case when p_active then null else now() end
   where id = p_user_id;
  perform set_config('app.identity_privileged', 'off', true);

  insert into public.auth_events (org_id, user_id, event, session_id, detail)
  values (v_org, p_user_id, 'access_changed', auth.jwt()->>'session_id',
          jsonb_build_object('active', p_active));

  perform public.append_audit(case when p_active then 'activate' else 'revoke' end,
    'profile', p_user_id::text, jsonb_build_object('active', p_active)::text);
end;
$$;

-- Fixed copy of the 0010 body: the live definition references the undefined
-- identifiers p_user_id_id / p_user. Role assignment itself is unchanged and
-- resolves the workspace through current_org_id() above.
create or replace function public.approve_profile(p_user_id uuid, p_role text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org  uuid := public.current_org_id();
  v_role text;
  v_inst uuid;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'PROFILE_NOT_FOUND' using errcode = 'P0001';
  end if;

  v_role := coalesce(p_role,
                     (select requested_role from public.profiles where id = p_user_id),
                     'reception');
  if not public.is_valid_role(v_role) then
    raise exception 'INVALID_ROLE' using errcode = 'P0001';
  end if;

  perform set_config('app.identity_privileged', 'on', true);
  update public.profiles set verified = true, disabled_at = null where id = p_user_id;
  perform set_config('app.identity_privileged', 'off', true);

  select i.id into v_inst
    from public.org_role_instances i
   where i.org_id = v_org and i.role_key = v_role and i.status = 'active'
     and not exists (select 1 from public.role_assignments ra
                     where ra.role_instance_id = i.id and ra.revoked_at is null)
   order by i.slot_no limit 1;
  if v_inst is null then
    v_inst := public.create_role_instance(v_role, null);
  end if;

  begin
    perform public.assign_role(p_user_id, v_inst);
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'ALREADY_ASSIGNED' then raise; end if;
  end;

  perform public.append_audit('approve', 'profile', p_user_id::text,
          jsonb_build_object('role_key', v_role, 'slot', v_inst)::text);
end;
$$;

-- Single-workspace deployment: additional organizations are not supported.
create or replace function public.create_organization(p_name text, p_slug text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'MULTI_ORG_DISABLED' using errcode = '42501';
end;
$$;

create or replace function public.archive_organization(p_confirm text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'MULTI_ORG_DISABLED' using errcode = '42501';
end;
$$;

create or replace function public.switch_active_org(p_org uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  if p_org is distinct from public.workspace_org_id() then
    raise exception 'NOT_A_MEMBER' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.org_memberships m
      join public.organizations o on o.id = m.org_id
     where m.user_id = v_uid and m.org_id = p_org
       and m.status = 'active' and o.status = 'active'
  ) then
    raise exception 'NOT_A_MEMBER' using errcode = '42501';
  end if;

  update public.profiles set active_org_id = p_org where id = v_uid;
  perform public.sync_legacy_profile(v_uid);
  perform public.append_audit('update', 'profiles', v_uid::text,
          jsonb_build_object('active_org_id', p_org)::text);
end;
$$;

do $$
begin
  if public.workspace_org_id() is null then
    raise exception 'SINGLE_WORKSPACE_NOT_RESOLVED' using errcode = 'P0001';
  end if;
  if has_function_privilege('anon', 'public.workspace_org_id()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.workspace_org_id()', 'EXECUTE') then
    raise exception 'WORKSPACE_HELPER_EXPOSED';
  end if;
end;
$$;

commit;
