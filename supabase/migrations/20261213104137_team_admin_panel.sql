-- Settings Team panel: one admin-gated listing RPC for people, their role
-- slots, and free slots available for assignment. Additive only; the existing
-- assign/revoke/suspend/approve RPCs remain the only write paths and all of
-- them re-check is_admin() server-side (global since 20261211113946).

begin;

set local search_path = public, extensions;

create or replace function public.list_team_members()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid := public.workspace_org_id();
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_org is null then
    raise exception 'WORKSPACE_NOT_RESOLVED' using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'members', coalesce((
      select jsonb_agg(member order by member->>'full_name')
      from (
        select jsonb_build_object(
          'user_id', p.id,
          'full_name', p.full_name,
          'email', p.email,
          'legacy_role', p.role,
          'verified', p.verified,
          'disabled_at', p.disabled_at,
          'is_self', p.id = auth.uid(),
          'is_owner', o.owner_user_id = p.id,
          'membership_status', m.status,
          'assignments', coalesce((
            select jsonb_agg(jsonb_build_object(
              'assignment_id', ra.id,
              'instance_id', ri.id,
              'role_key', ri.role_key,
              'label', ri.label,
              'slot_no', ri.slot_no
            ) order by ri.role_key, ri.slot_no)
              from public.role_assignments ra
              join public.org_role_instances ri on ri.id = ra.role_instance_id
             where ra.membership_id = m.id
               and ra.revoked_at is null
          ), '[]'::jsonb)
        ) as member
        from public.org_memberships m
        join public.profiles p on p.id = m.user_id
        join public.organizations o on o.id = m.org_id
        where m.org_id = v_org
      ) members
    ), '[]'::jsonb),
    'free_slots', coalesce((
      select jsonb_agg(slot order by slot->>'role_key', (slot->>'slot_no')::int)
      from (
        select jsonb_build_object(
          'instance_id', i.id,
          'role_key', i.role_key,
          'label', i.label,
          'slot_no', i.slot_no
        ) as slot
        from public.org_role_instances i
        where i.org_id = v_org
          and i.status = 'active'
          and not exists (
            select 1 from public.role_assignments ra
            where ra.role_instance_id = i.id and ra.revoked_at is null
          )
      ) slots
    ), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.list_team_members() from public, anon, authenticated;
grant execute on function public.list_team_members() to authenticated;

-- Close the anon/PUBLIC execute surface inherited from 0010 defaults on the
-- team-administration RPCs. Bodies already fail closed for non-admins; this
-- removes anonymous route surface entirely.
revoke execute on function public.assign_role(uuid, uuid) from public, anon;
revoke execute on function public.revoke_role(uuid) from public, anon;
revoke execute on function public.suspend_membership(uuid, boolean) from public, anon;
revoke execute on function public.create_role_instance(text, text) from public, anon;

do $$
begin
  if not has_function_privilege('authenticated', 'public.list_team_members()', 'EXECUTE')
     or has_function_privilege('anon', 'public.list_team_members()', 'EXECUTE') then
    raise exception 'INVALID_TEAM_LIST_GRANT';
  end if;
  if has_function_privilege('anon', 'public.assign_role(uuid,uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.revoke_role(uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.suspend_membership(uuid,boolean)', 'EXECUTE')
     or has_function_privilege('anon', 'public.create_role_instance(text,text)', 'EXECUTE') then
    raise exception 'ANON_TEAM_RPC_SURFACE_REMAINS';
  end if;
end;
$$;

commit;
