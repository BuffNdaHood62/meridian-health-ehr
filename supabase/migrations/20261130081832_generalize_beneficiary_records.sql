-- Generalize the applied monthly records schema without rewriting history.
-- Rows, UUIDs, bcrypt hashes, password versions and unlock sessions are retained.
-- Existing student_* audit action values remain valid as historical events; new
-- writes use beneficiary_* and record_* names.

begin;

set local search_path = public, extensions;

lock table
  public.health_record_entitlements,
  public.health_record_months,
  public.health_folders,
  public.health_students,
  public.health_folder_students,
  public.health_measurements,
  public.health_folder_sessions,
  public.health_folder_unlock_attempts,
  public.health_access_logs
in access exclusive mode;

create temporary table beneficiary_record_rename_counts as
select
  (select count(*) from public.health_record_entitlements) as entitlements,
  (select count(*) from public.health_record_months) as months,
  (select count(*) from public.health_folders) as folders,
  (select count(*) from public.health_students) as beneficiaries,
  (select count(*) from public.health_folder_students) as memberships,
  (select count(*) from public.health_measurements) as measurements,
  (select count(*) from public.health_folder_sessions) as sessions,
  (select count(*) from public.health_folder_unlock_attempts) as unlock_attempts,
  (select count(*) from public.health_access_logs) as access_logs;

-- Function argument names are part of the PostgREST RPC contract.


drop function public.health_records_role();

drop function public.health_records_can_view();

drop function public.health_records_can_manage();

drop function public.health_folder_is_unlocked(uuid);

drop function public.health_require_view();

drop function public.health_require_manage();

drop function public.health_require_folder_access(uuid);

drop function public.health_validate_measurement_month(uuid, timestamptz);

drop function public.health_log(uuid, text, jsonb);

drop function public.get_health_access();

drop function public.list_health_access_users();

drop function public.set_health_access(uuid, text);

drop function public.list_health_months();

drop function public.create_health_month(integer, integer);

drop function public.list_health_folders(uuid);

drop function public.create_health_folder(uuid, text, text, integer);

drop function public.rename_health_folder(uuid, text);

drop function public.delete_health_folder(uuid, text);

drop function public.set_health_folder_password(uuid, text, boolean, integer);

drop function public.unlock_health_folder(uuid, text);

drop function public.close_health_folder(uuid);

drop function public.list_health_students(uuid);

drop function public.add_health_student(uuid, text, text);

drop function public.update_health_student(uuid, uuid, text, text);

drop function public.remove_health_student(uuid, uuid);

drop function public.list_health_measurements(uuid, uuid);

drop function public.add_health_measurement(uuid, uuid, timestamptz, numeric, numeric, integer, integer, integer, integer);

drop function public.update_health_measurement(uuid, uuid, timestamptz, numeric, numeric, integer, integer, integer, integer);

drop function public.list_health_access_logs(uuid);


-- Table and column renames preserve all foreign keys and stored values.


alter table public.health_record_entitlements rename to record_entitlements;

alter table public.health_record_months rename to record_months;

alter table public.health_folders rename to record_folders;

alter table public.health_students rename to beneficiaries;

alter table public.health_folder_students rename to record_folder_beneficiaries;

alter table public.health_folder_sessions rename to record_folder_sessions;

alter table public.health_folder_unlock_attempts rename to record_folder_unlock_attempts;

alter table public.health_access_logs rename to record_access_logs;

alter table public.beneficiaries rename column student_number to registration_number;

alter table public.record_folder_beneficiaries rename column student_id to beneficiary_id;


-- Constraint-owned indexes follow their constraint; rename standalone indexes too.


do $$
declare
  v_constraint text;
  v_table text;
  v_new_name text;
begin
  for v_constraint, v_table in
    select conname, conrelid::regclass::text from pg_constraint
     where connamespace = 'public'::regnamespace and conname like 'health%'
       and conrelid in (
         'public.record_entitlements'::regclass, 'public.record_months'::regclass,
         'public.record_folders'::regclass, 'public.beneficiaries'::regclass,
         'public.record_folder_beneficiaries'::regclass,
         'public.health_measurements'::regclass, 'public.record_folder_sessions'::regclass,
         'public.record_folder_unlock_attempts'::regclass, 'public.record_access_logs'::regclass
       )
  loop
    v_new_name := replace(replace(replace(replace(replace(replace(replace(replace(replace(v_constraint,
      'health_record_entitlements', 'record_entitlements'),
      'health_record_months', 'record_months'),
      'health_folder_students', 'record_folder_beneficiaries'),
      'health_folder_sessions', 'record_folder_sessions'),
      'health_folder_unlock_attempts', 'record_folder_unlock_attempts'),
      'health_access_logs', 'record_access_logs'),
      'health_students', 'beneficiaries'),
      'health_folders', 'record_folders'),
      'health_folder', 'record_folder');
    v_new_name := replace(replace(v_new_name, 'student_id', 'beneficiary_id'), 'student_number', 'registration_number');
    if v_constraint <> v_new_name then
      execute format('alter table %s rename constraint %I to %I', v_table, v_constraint, v_new_name);
    end if;
  end loop;
end;
$$;

alter index public.health_folders_month_name_key rename to record_folders_month_name_key;

alter index public.health_folders_org_month_idx rename to record_folders_org_month_idx;

alter index public.health_students_org_number_key rename to beneficiaries_org_registration_number_key;

alter index public.health_students_org_unnumbered_name_key rename to beneficiaries_org_unnumbered_name_key;

alter index public.health_folder_students_folder_idx rename to record_folder_beneficiaries_folder_idx;

alter index public.health_folder_students_student_idx rename to record_folder_beneficiaries_beneficiary_idx;

alter index public.health_folder_sessions_user_idx rename to record_folder_sessions_user_idx;

alter index public.health_folder_sessions_expiry_idx rename to record_folder_sessions_expiry_idx;

alter index public.health_access_logs_org_time_idx rename to record_access_logs_org_time_idx;

alter index public.health_access_logs_folder_time_idx rename to record_access_logs_folder_time_idx;


-- Recreate every function body: Postgres does not rewrite PL/pgSQL source on rename.


create or replace function public.record_access_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.is_admin() then 'admin'
    when exists (
      select 1
        from public.record_entitlements e
        join public.org_memberships m on m.org_id = e.org_id and m.user_id = e.user_id
       where e.org_id = public.current_org_id()
         and e.user_id = auth.uid()
         and m.status = 'active'
         and e.access_level = 'health_staff'
    ) then 'health_staff'
    when exists (
      select 1
        from public.record_entitlements e
        join public.org_memberships m on m.org_id = e.org_id and m.user_id = e.user_id
       where e.org_id = public.current_org_id()
         and e.user_id = auth.uid()
         and m.status = 'active'
         and e.access_level = 'viewer'
    ) then 'viewer'
    else 'none'
  end;
$$;

create or replace function public.record_access_can_view()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.record_access_role() <> 'none';
$$;

create or replace function public.record_access_can_manage()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.record_access_role() in ('admin', 'health_staff');
$$;

create or replace function public.record_folder_is_unlocked(p_folder_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.record_folder_sessions s
      join public.record_folders f on f.id = s.folder_id
     where s.folder_id = p_folder_id
       and s.user_id = auth.uid()
       and s.auth_session_id = coalesce(auth.jwt()->>'session_id', '')
       and s.password_version = f.password_version
       and s.expires_at > now()
  );
$$;

create or replace function public.record_require_view()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.record_access_can_view() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.record_require_manage()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.record_access_can_manage() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.record_require_folder_access(p_folder_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_folder public.record_folders%rowtype;
begin
  select * into v_folder from public.record_folders where id = p_folder_id;
  if not found then
    raise exception 'FOLDER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_folder.org_id is distinct from public.current_org_id() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_folder.password_hash is not null and not public.record_folder_is_unlocked(p_folder_id) then
    raise exception 'FOLDER_LOCKED' using errcode = '42501';
  end if;
  return v_folder.org_id;
end;
$$;

create or replace function public.record_validate_measurement_month(p_folder_id uuid, p_measured_at timestamptz)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_year integer;
  v_month integer;
begin
  select m.record_year, m.record_month into v_year, v_month
    from public.record_folders f
    join public.record_months m on m.id = f.month_id
   where f.id = p_folder_id;
  if p_measured_at is null
     or extract(year from (p_measured_at at time zone 'UTC'))::integer <> v_year
     or extract(month from (p_measured_at at time zone 'UTC'))::integer <> v_month then
    raise exception 'MEASUREMENT_OUTSIDE_MONTH' using errcode = '22023';
  end if;
end;
$$;

create or replace function public.record_log(
  p_folder_id uuid,
  p_action text,
  p_detail jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_folder_name text;
begin
  if p_folder_id is not null then
    select name into v_folder_name from public.record_folders where id = p_folder_id;
  end if;
  insert into public.record_access_logs
    (org_id, folder_id, folder_name, user_id, action, detail)
  values
    (public.current_org_id(), p_folder_id, v_folder_name, auth.uid(), p_action,
     coalesce(p_detail, '{}'::jsonb));
  perform public.append_audit('record_' || p_action, 'record_folder',
    coalesce(p_folder_id::text, '-'), coalesce(p_detail, '{}'::jsonb)::text);
end;
$$;

create or replace function public.get_record_access()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := public.record_access_role();
begin
  return jsonb_build_object(
    'role', v_role,
    'can_view', v_role <> 'none',
    'can_manage', v_role in ('admin', 'health_staff'),
    'can_manage_password', v_role = 'admin'
  );
end;
$$;

create or replace function public.list_record_access_users()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'user_id', p.id,
      'full_name', p.full_name,
      'email', p.email,
      'app_role', p.role,
      'access_level', e.access_level
    ) order by lower(p.full_name))
    from public.org_memberships m
    join public.profiles p on p.id = m.user_id
    left join public.record_entitlements e on e.org_id = m.org_id and e.user_id = m.user_id
    where m.org_id = public.current_org_id() and m.status = 'active'
  ), '[]'::jsonb);
end;
$$;

create or replace function public.set_record_access(p_user_id uuid, p_access_level text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.org_memberships
     where org_id = public.current_org_id() and user_id = p_user_id and status = 'active'
  ) then
    raise exception 'TARGET_NOT_ACTIVE_MEMBER' using errcode = 'P0002';
  end if;
  if p_access_level is not null and p_access_level not in ('viewer', 'health_staff') then
    raise exception 'INVALID_ACCESS_LEVEL' using errcode = '22023';
  end if;

  if p_access_level is null then
    delete from public.record_entitlements
     where org_id = public.current_org_id() and user_id = p_user_id;
  else
    insert into public.record_entitlements (org_id, user_id, access_level, granted_by)
    values (public.current_org_id(), p_user_id, p_access_level, auth.uid())
    on conflict (org_id, user_id) do update
      set access_level = excluded.access_level, granted_by = auth.uid(), granted_at = now();
  end if;

  perform public.record_log(null, case when p_access_level is null then 'access_revoked' else 'access_granted' end,
    jsonb_build_object('target_user_id', p_user_id, 'access_level', p_access_level));
  return jsonb_build_object('ok', true, 'user_id', p_user_id, 'access_level', p_access_level);
end;
$$;

create or replace function public.list_record_months()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.record_require_view();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m.id,
      'year', m.record_year,
      'month', m.record_month,
      'folder_count', (select count(*)::int from public.record_folders f where f.month_id = m.id)
    ) order by m.record_year desc, m.record_month desc)
    from public.record_months m
    where m.org_id = public.current_org_id()
  ), '[]'::jsonb);
end;
$$;

create or replace function public.create_record_month(p_year integer, p_month integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  perform public.record_require_manage();
  if p_year is null or p_year not between 2000 and 2100 or p_month is null or p_month not between 1 and 12 then
    raise exception 'INVALID_MONTH' using errcode = '22023';
  end if;

  insert into public.record_months (org_id, record_year, record_month, created_by)
  values (public.current_org_id(), p_year, p_month, auth.uid())
  on conflict (org_id, record_year, record_month) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.record_months
     where org_id = public.current_org_id() and record_year = p_year and record_month = p_month;
  end if;

  perform public.record_log(null, 'month_create', jsonb_build_object('year', p_year, 'month', p_month));
  return jsonb_build_object('ok', true, 'id', v_id, 'year', p_year, 'month', p_month);
end;
$$;

create or replace function public.list_record_folders(p_month_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.record_require_view();
  if not exists (
    select 1 from public.record_months m
     where m.id = p_month_id and m.org_id = public.current_org_id()
  ) then
    raise exception 'MONTH_NOT_FOUND' using errcode = 'P0002';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', f.id,
      'month_id', f.month_id,
      'name', f.name,
      'beneficiary_count', (select count(*)::int from public.record_folder_beneficiaries fs where fs.folder_id = f.id),
      'password_protected', f.password_hash is not null,
      'unlocked', public.record_folder_is_unlocked(f.id),
      'session_timeout_minutes', f.session_timeout_minutes,
      'can_manage', public.record_access_can_manage(),
      'can_manage_password', public.is_admin()
    ) order by lower(f.name))
    from public.record_folders f
    where f.month_id = p_month_id and f.org_id = public.current_org_id()
  ), '[]'::jsonb);
end;
$$;

create or replace function public.create_record_folder(
  p_month_id uuid,
  p_name text,
  p_password text default null,
  p_session_timeout_minutes integer default 15
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
  v_hash text;
begin
  perform public.record_require_manage();
  if coalesce(length(btrim(p_name)), 0) not between 1 and 80 then
    raise exception 'INVALID_FOLDER_NAME' using errcode = '22023';
  end if;
  if p_session_timeout_minutes is null or p_session_timeout_minutes not between 5 and 120 then
    raise exception 'INVALID_SESSION_TIMEOUT' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.record_months m
     where m.id = p_month_id and m.org_id = public.current_org_id()
  ) then
    raise exception 'MONTH_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_password is not null then
    if not public.is_admin() then
      raise exception 'PASSWORD_MANAGEMENT_FORBIDDEN' using errcode = '42501';
    end if;
    if octet_length(p_password) not between 8 and 72 then
      raise exception 'INVALID_PASSWORD' using errcode = '22023';
    end if;
    v_hash := crypt(p_password, gen_salt('bf', 12));
  end if;

  begin
    insert into public.record_folders
      (org_id, month_id, name, password_hash, password_updated_at, session_timeout_minutes, created_by, updated_by)
    values
      (public.current_org_id(), p_month_id, btrim(p_name), v_hash,
       case when v_hash is null then null else now() end,
       p_session_timeout_minutes, auth.uid(), auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'FOLDER_NAME_EXISTS' using errcode = '23505';
  end;

  perform public.record_log(v_id, 'folder_create', jsonb_build_object('name', btrim(p_name), 'password_protected', v_hash is not null));
  return jsonb_build_object('ok', true, 'id', v_id, 'name', btrim(p_name));
end;
$$;

create or replace function public.rename_record_folder(p_folder_id uuid, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.record_require_manage();
  perform public.record_require_folder_access(p_folder_id);
  if coalesce(length(btrim(p_name)), 0) not between 1 and 80 then
    raise exception 'INVALID_FOLDER_NAME' using errcode = '22023';
  end if;
  begin
    update public.record_folders
       set name = btrim(p_name), updated_by = auth.uid(), updated_at = now()
     where id = p_folder_id;
  exception when unique_violation then
    raise exception 'FOLDER_NAME_EXISTS' using errcode = '23505';
  end;
  perform public.record_log(p_folder_id, 'folder_rename', jsonb_build_object('name', btrim(p_name)));
  return jsonb_build_object('ok', true, 'id', p_folder_id, 'name', btrim(p_name));
end;
$$;

create or replace function public.delete_record_folder(p_folder_id uuid, p_confirm_name text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  perform public.record_require_manage();
  select name into v_name from public.record_folders
   where id = p_folder_id and org_id = public.current_org_id();
  if not found then
    raise exception 'FOLDER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_confirm_name is distinct from v_name then
    raise exception 'CONFIRMATION_REQUIRED' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.record_folder_beneficiaries where folder_id = p_folder_id) then
    raise exception 'FOLDER_NOT_EMPTY' using errcode = 'P0001';
  end if;
  perform public.record_log(p_folder_id, 'folder_delete', jsonb_build_object('name', v_name));
  delete from public.record_folders where id = p_folder_id;
  return jsonb_build_object('ok', true, 'id', p_folder_id);
end;
$$;

create or replace function public.set_record_folder_password(
  p_folder_id uuid,
  p_password text default null,
  p_remove boolean default false,
  p_session_timeout_minutes integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_timeout integer;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'PASSWORD_MANAGEMENT_FORBIDDEN' using errcode = '42501';
  end if;
  perform id from public.record_folders
   where id = p_folder_id and org_id = public.current_org_id() for update;
  if not found then
    raise exception 'FOLDER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_session_timeout_minutes is not null and p_session_timeout_minutes not between 5 and 120 then
    raise exception 'INVALID_SESSION_TIMEOUT' using errcode = '22023';
  end if;

  if p_remove then
    v_hash := null;
  else
    if p_password is null or octet_length(p_password) not between 8 and 72 then
      raise exception 'INVALID_PASSWORD' using errcode = '22023';
    end if;
    v_hash := crypt(p_password, gen_salt('bf', 12));
  end if;

  select session_timeout_minutes into v_timeout from public.record_folders where id = p_folder_id;
  v_timeout := coalesce(p_session_timeout_minutes, v_timeout);

  update public.record_folders
     set password_hash = v_hash,
         password_version = password_version + 1,
         password_updated_at = case when v_hash is null then null else now() end,
         session_timeout_minutes = v_timeout,
         updated_by = auth.uid(),
         updated_at = now()
   where id = p_folder_id;

  delete from public.record_folder_sessions where folder_id = p_folder_id;
  delete from public.record_folder_unlock_attempts where folder_id = p_folder_id;
  perform public.record_log(p_folder_id, case when v_hash is null then 'password_removed' else 'password_set' end,
    jsonb_build_object('session_timeout_minutes', v_timeout));
  return jsonb_build_object('ok', true, 'id', p_folder_id, 'password_protected', v_hash is not null,
    'session_timeout_minutes', v_timeout);
end;
$$;

create or replace function public.unlock_record_folder(p_folder_id uuid, p_password text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_folder public.record_folders%rowtype;
  v_attempt public.record_folder_unlock_attempts%rowtype;
  v_expires timestamptz;
  v_remaining integer;
begin
  perform public.record_require_view();
  select * into v_folder from public.record_folders where id = p_folder_id for update;
  if not found then
    raise exception 'FOLDER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_folder.org_id is distinct from public.current_org_id() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_folder.password_hash is null then
    return jsonb_build_object('ok', true, 'password_protected', false, 'already_unlocked', true);
  end if;
  if public.record_folder_is_unlocked(p_folder_id) then
    select expires_at into v_expires from public.record_folder_sessions
     where folder_id = p_folder_id and user_id = auth.uid();
    return jsonb_build_object('ok', true, 'password_protected', true, 'already_unlocked', true, 'expires_at', v_expires);
  end if;

  select * into v_attempt from public.record_folder_unlock_attempts
   where folder_id = p_folder_id and user_id = auth.uid() for update;
  if found and v_attempt.locked_until is not null and v_attempt.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'RATE_LIMITED',
      'retry_after_seconds', greatest(1, ceil(extract(epoch from (v_attempt.locked_until - now())))::int));
  end if;

  if p_password is null or octet_length(p_password) = 0 then
    return jsonb_build_object('ok', false, 'error', 'PASSWORD_REQUIRED');
  end if;
  if octet_length(p_password) > 72 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_PASSWORD');
  end if;

  if crypt(p_password, v_folder.password_hash) = v_folder.password_hash then
    v_expires := now() + make_interval(mins => v_folder.session_timeout_minutes);
    insert into public.record_folder_sessions
      (org_id, folder_id, user_id, auth_session_id, password_version, expires_at)
    values
      (v_folder.org_id, p_folder_id, auth.uid(), coalesce(auth.jwt()->>'session_id', ''),
       v_folder.password_version, v_expires)
    on conflict (folder_id, user_id) do update
      set auth_session_id = excluded.auth_session_id,
          password_version = excluded.password_version,
          expires_at = excluded.expires_at,
          last_used_at = now();
    delete from public.record_folder_unlock_attempts where folder_id = p_folder_id and user_id = auth.uid();
    perform public.record_log(p_folder_id, 'unlock_success', jsonb_build_object('expires_at', v_expires));
    return jsonb_build_object('ok', true, 'password_protected', true, 'already_unlocked', false, 'expires_at', v_expires);
  end if;

  if found then
    if v_attempt.window_started_at < now() - interval '15 minutes' then
      v_attempt.failed_count := 0;
      v_attempt.window_started_at := now();
    end if;
    v_remaining := greatest(5 - (v_attempt.failed_count + 1), 0);
    update public.record_folder_unlock_attempts
       set failed_count = v_attempt.failed_count + 1,
           window_started_at = v_attempt.window_started_at,
           locked_until = case when v_remaining = 0 then now() + interval '15 minutes' else null end
     where id = v_attempt.id;
  else
    v_remaining := 4;
    insert into public.record_folder_unlock_attempts
      (org_id, folder_id, user_id, failed_count, window_started_at, locked_until)
    values
      (v_folder.org_id, p_folder_id, auth.uid(), 1, now(), null);
  end if;

  perform public.record_log(p_folder_id, 'unlock_failed', jsonb_build_object('remaining_attempts', v_remaining));
  return jsonb_build_object('ok', false, 'error', 'INCORRECT_PASSWORD', 'remaining_attempts', v_remaining,
    'retry_after_seconds', case when v_remaining = 0 then 900 else null end);
end;
$$;

create or replace function public.close_record_folder(p_folder_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.record_require_view();
  delete from public.record_folder_sessions where folder_id = p_folder_id and user_id = auth.uid();
  perform public.record_log(p_folder_id, 'folder_close', '{}'::jsonb);
  return jsonb_build_object('ok', true, 'id', p_folder_id);
end;
$$;

create or replace function public.list_record_beneficiaries(p_folder_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.record_require_view();
  perform public.record_require_folder_access(p_folder_id);
  perform public.record_log(p_folder_id, 'record_read', jsonb_build_object('view', 'beneficiaries'));
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'membership_id', fs.id,
      'beneficiary_id', s.id,
      'full_name', s.full_name,
      'registration_number', s.registration_number,
      'folder_name', f.name,
      'measurement_count', (select count(*)::int from public.health_measurements m where m.membership_id = fs.id),
      'last_measurement_at', (select max(m.measured_at) from public.health_measurements m where m.membership_id = fs.id)
    ) order by lower(s.full_name))
    from public.record_folder_beneficiaries fs
    join public.beneficiaries s on s.id = fs.beneficiary_id
    join public.record_folders f on f.id = fs.folder_id
    where fs.folder_id = p_folder_id and fs.org_id = public.current_org_id()
  ), '[]'::jsonb);
end;
$$;

create or replace function public.add_record_beneficiary(
  p_folder_id uuid,
  p_full_name text,
  p_registration_number text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_beneficiary_id uuid;
  v_membership_id uuid;
  v_name text := btrim(coalesce(p_full_name, ''));
  v_number text := nullif(btrim(coalesce(p_registration_number, '')), '');
begin
  perform public.record_require_manage();
  perform public.record_require_folder_access(p_folder_id);
  if length(v_name) not between 1 and 120 then
    raise exception 'INVALID_BENEFICIARY_NAME' using errcode = '22023';
  end if;
  if v_number is not null and length(v_number) > 60 then
    raise exception 'INVALID_BENEFICIARY_NUMBER' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    public.current_org_id()::text || ':' || coalesce(lower(v_number), lower(v_name)), 0
  ));

  if v_number is not null then
    select id into v_beneficiary_id from public.beneficiaries
     where org_id = public.current_org_id() and lower(btrim(registration_number)) = lower(v_number);
  end if;
  if v_beneficiary_id is null then
    select id into v_beneficiary_id from public.beneficiaries
     where org_id = public.current_org_id()
       and lower(btrim(full_name)) = lower(v_name)
       and registration_number is null;
  end if;
  if v_beneficiary_id is null then
    insert into public.beneficiaries (org_id, full_name, registration_number, created_by, updated_by)
    values (public.current_org_id(), v_name, v_number, auth.uid(), auth.uid())
    returning id into v_beneficiary_id;
  elsif v_number is not null then
    update public.beneficiaries
       set registration_number = v_number, updated_by = auth.uid(), updated_at = now()
     where id = v_beneficiary_id and registration_number is null;
  end if;

  insert into public.record_folder_beneficiaries (org_id, folder_id, beneficiary_id, added_by)
  values (public.current_org_id(), p_folder_id, v_beneficiary_id, auth.uid())
  on conflict (folder_id, beneficiary_id) do nothing
  returning id into v_membership_id;
  if v_membership_id is null then
    select id into v_membership_id from public.record_folder_beneficiaries
     where folder_id = p_folder_id and beneficiary_id = v_beneficiary_id;
  end if;

  perform public.record_log(p_folder_id, 'beneficiary_add', jsonb_build_object(
    'beneficiary_id', v_beneficiary_id, 'membership_id', v_membership_id, 'registration_number', v_number));
  return jsonb_build_object('ok', true, 'membership_id', v_membership_id, 'beneficiary_id', v_beneficiary_id,
    'full_name', v_name, 'registration_number', v_number);
end;
$$;

create or replace function public.update_record_beneficiary(
  p_folder_id uuid,
  p_membership_id uuid,
  p_full_name text,
  p_registration_number text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_beneficiary_id uuid;
  v_name text := btrim(coalesce(p_full_name, ''));
  v_number text := nullif(btrim(coalesce(p_registration_number, '')), '');
begin
  perform public.record_require_manage();
  perform public.record_require_folder_access(p_folder_id);
  if length(v_name) not between 1 and 120 or (v_number is not null and length(v_number) > 60) then
    raise exception 'INVALID_BENEFICIARY_DETAILS' using errcode = '22023';
  end if;
  select beneficiary_id into v_beneficiary_id from public.record_folder_beneficiaries
   where id = p_membership_id and folder_id = p_folder_id and org_id = public.current_org_id();
  if not found then
    raise exception 'BENEFICIARY_NOT_IN_FOLDER' using errcode = 'P0002';
  end if;
  begin
    update public.beneficiaries
       set full_name = v_name,
           registration_number = v_number,
           updated_by = auth.uid(),
           updated_at = now()
     where id = v_beneficiary_id;
  exception when unique_violation then
    raise exception 'BENEFICIARY_NUMBER_EXISTS' using errcode = '23505';
  end;
  perform public.record_log(p_folder_id, 'beneficiary_update', jsonb_build_object(
    'beneficiary_id', v_beneficiary_id, 'membership_id', p_membership_id));
  return jsonb_build_object('ok', true, 'membership_id', p_membership_id, 'beneficiary_id', v_beneficiary_id,
    'full_name', v_name, 'registration_number', v_number);
end;
$$;

create or replace function public.remove_record_beneficiary(p_folder_id uuid, p_membership_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_beneficiary_id uuid;
begin
  perform public.record_require_manage();
  perform public.record_require_folder_access(p_folder_id);
  select beneficiary_id into v_beneficiary_id from public.record_folder_beneficiaries
   where id = p_membership_id and folder_id = p_folder_id and org_id = public.current_org_id();
  if not found then
    raise exception 'BENEFICIARY_NOT_IN_FOLDER' using errcode = 'P0002';
  end if;
  perform public.record_log(p_folder_id, 'beneficiary_remove', jsonb_build_object(
    'beneficiary_id', v_beneficiary_id, 'membership_id', p_membership_id));
  delete from public.record_folder_beneficiaries where id = p_membership_id;
  if not exists (select 1 from public.record_folder_beneficiaries where beneficiary_id = v_beneficiary_id) then
    delete from public.beneficiaries where id = v_beneficiary_id;
  end if;
  return jsonb_build_object('ok', true, 'membership_id', p_membership_id, 'beneficiary_id', v_beneficiary_id);
end;
$$;

create or replace function public.list_health_measurements(p_folder_id uuid, p_membership_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.record_require_view();
  perform public.record_require_folder_access(p_folder_id);
  if not exists (
    select 1 from public.record_folder_beneficiaries fs
     where fs.id = p_membership_id and fs.folder_id = p_folder_id and fs.org_id = public.current_org_id()
  ) then
    raise exception 'BENEFICIARY_NOT_IN_FOLDER' using errcode = 'P0002';
  end if;
  perform public.record_log(p_folder_id, 'record_read', jsonb_build_object('view', 'measurements', 'membership_id', p_membership_id));
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m.id,
      'membership_id', m.membership_id,
      'measured_at', m.measured_at,
      'temperature_c', m.temperature_c,
      'weight_kg', m.weight_kg,
      'bp_systolic', m.bp_systolic,
      'bp_diastolic', m.bp_diastolic,
      'spo2', m.spo2,
      'heart_rate', m.heart_rate,
      'recorded_by', m.recorded_by,
      'recorded_by_name', p.full_name,
      'created_at', m.created_at,
      'updated_at', m.updated_at
    ) order by m.measured_at desc)
    from public.health_measurements m
    left join public.profiles p on p.id = m.recorded_by
    where m.membership_id = p_membership_id and m.org_id = public.current_org_id()
  ), '[]'::jsonb);
end;
$$;

create or replace function public.add_health_measurement(
  p_folder_id uuid,
  p_membership_id uuid,
  p_measured_at timestamptz default now(),
  p_temperature_c numeric default null,
  p_weight_kg numeric default null,
  p_bp_systolic integer default null,
  p_bp_diastolic integer default null,
  p_spo2 integer default null,
  p_heart_rate integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  perform public.record_require_manage();
  perform public.record_require_folder_access(p_folder_id);
  if not exists (
    select 1 from public.record_folder_beneficiaries fs
     where fs.id = p_membership_id and fs.folder_id = p_folder_id and fs.org_id = public.current_org_id()
  ) then
    raise exception 'BENEFICIARY_NOT_IN_FOLDER' using errcode = 'P0002';
  end if;
  if p_measured_at is null or p_measured_at > now() + interval '5 minutes' then
    raise exception 'INVALID_MEASUREMENT_TIME' using errcode = '22023';
  end if;
  perform public.record_validate_measurement_month(p_folder_id, p_measured_at);
  if p_temperature_c is not null and p_temperature_c not between 25 and 45
     or p_weight_kg is not null and p_weight_kg not between 0.3 and 300
     or p_bp_systolic is not null and p_bp_systolic not between 40 and 260
     or p_bp_diastolic is not null and p_bp_diastolic not between 20 and 200
     or p_spo2 is not null and p_spo2 not between 50 and 100
     or p_heart_rate is not null and p_heart_rate not between 20 and 250 then
    raise exception 'INVALID_MEASUREMENT_VALUE' using errcode = '22023';
  end if;
  if (p_bp_systolic is null) <> (p_bp_diastolic is null) then
    raise exception 'BP_PAIR_REQUIRED' using errcode = '22023';
  end if;
  if p_temperature_c is null and p_weight_kg is null and p_bp_systolic is null
     and p_spo2 is null and p_heart_rate is null then
    raise exception 'MEASUREMENT_REQUIRED' using errcode = '22023';
  end if;

  insert into public.health_measurements
    (org_id, membership_id, measured_at, temperature_c, weight_kg, bp_systolic,
     bp_diastolic, spo2, heart_rate, recorded_by)
  values
    (public.current_org_id(), p_membership_id, p_measured_at, p_temperature_c, p_weight_kg,
     p_bp_systolic, p_bp_diastolic, p_spo2, p_heart_rate, auth.uid())
  returning id into v_id;

  perform public.record_log(p_folder_id, 'measurement_add', jsonb_build_object(
    'measurement_id', v_id, 'membership_id', p_membership_id, 'measured_at', p_measured_at));
  return jsonb_build_object('ok', true, 'id', v_id, 'membership_id', p_membership_id);
end;
$$;

create or replace function public.update_health_measurement(
  p_folder_id uuid,
  p_measurement_id uuid,
  p_measured_at timestamptz default null,
  p_temperature_c numeric default null,
  p_weight_kg numeric default null,
  p_bp_systolic integer default null,
  p_bp_diastolic integer default null,
  p_spo2 integer default null,
  p_heart_rate integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_membership_id uuid;
  v_current public.health_measurements%rowtype;
begin
  perform public.record_require_manage();
  perform public.record_require_folder_access(p_folder_id);
  select * into v_current from public.health_measurements m
   where m.id = p_measurement_id and m.org_id = public.current_org_id();
  if not found then
    raise exception 'MEASUREMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  v_membership_id := v_current.membership_id;
  if not exists (
    select 1 from public.record_folder_beneficiaries fs
     where fs.id = v_membership_id and fs.folder_id = p_folder_id and fs.org_id = public.current_org_id()
  ) then
    raise exception 'MEASUREMENT_NOT_IN_FOLDER' using errcode = 'P0002';
  end if;
  if p_measured_at is not null then
    if p_measured_at > now() + interval '5 minutes' then
      raise exception 'INVALID_MEASUREMENT_TIME' using errcode = '22023';
    end if;
    perform public.record_validate_measurement_month(p_folder_id, p_measured_at);
  end if;

  update public.health_measurements
     set measured_at = coalesce(p_measured_at, measured_at),
         temperature_c = coalesce(p_temperature_c, temperature_c),
         weight_kg = coalesce(p_weight_kg, weight_kg),
         bp_systolic = coalesce(p_bp_systolic, bp_systolic),
         bp_diastolic = coalesce(p_bp_diastolic, bp_diastolic),
         spo2 = coalesce(p_spo2, spo2),
         heart_rate = coalesce(p_heart_rate, heart_rate),
         updated_at = now()
   where id = p_measurement_id;

  perform public.record_log(p_folder_id, 'measurement_update', jsonb_build_object(
    'measurement_id', p_measurement_id, 'membership_id', v_membership_id));
  return jsonb_build_object('ok', true, 'id', p_measurement_id, 'membership_id', v_membership_id);
end;
$$;

create or replace function public.list_record_access_logs(p_folder_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', l.id,
      'folder_id', l.folder_id,
      'folder_name', coalesce(l.folder_name, f.name),
      'user_id', l.user_id,
      'user_name', p.full_name,
      'action', l.action,
      'detail', l.detail,
      'created_at', l.created_at
    ) order by l.created_at desc)
    from public.record_access_logs l
    left join public.record_folders f on f.id = l.folder_id
    left join public.profiles p on p.id = l.user_id
    where l.org_id = public.current_org_id()
      and (p_folder_id is null or l.folder_id = p_folder_id)
  ), '[]'::jsonb);
end;
$$;


alter table public.record_access_logs drop constraint record_access_logs_action_check;

alter table public.record_access_logs add constraint record_access_logs_action_check check (action in (
  'month_create', 'folder_create', 'folder_rename', 'folder_delete',
  'password_set', 'password_removed', 'unlock_success', 'unlock_failed',
  'folder_close', 'beneficiary_add', 'beneficiary_update', 'beneficiary_remove',
  'student_add', 'student_update', 'student_remove',
  'measurement_add', 'measurement_update', 'record_read',
  'access_granted', 'access_revoked'
));


drop trigger if exists health_access_logs_immutable on public.record_access_logs;

drop trigger if exists record_access_logs_immutable on public.record_access_logs;

create trigger record_access_logs_immutable
before update or delete on public.record_access_logs
for each row execute function public.forbid_mutation();


-- Direct Data API access stays revoked; RPCs re-check authorization internally.


revoke all on public.record_entitlements from anon, authenticated;

revoke all on public.record_months from anon, authenticated;

revoke all on public.record_folders from anon, authenticated;

revoke all on public.beneficiaries from anon, authenticated;

revoke all on public.record_folder_beneficiaries from anon, authenticated;

revoke all on public.health_measurements from anon, authenticated;

revoke all on public.record_folder_sessions from anon, authenticated;

revoke all on public.record_folder_unlock_attempts from anon, authenticated;

revoke all on public.record_access_logs from anon, authenticated;

revoke execute on function public.record_access_role() from public, anon, authenticated;

revoke execute on function public.record_access_can_view() from public, anon, authenticated;

revoke execute on function public.record_access_can_manage() from public, anon, authenticated;

revoke execute on function public.record_folder_is_unlocked(uuid) from public, anon, authenticated;

revoke execute on function public.record_require_view() from public, anon, authenticated;

revoke execute on function public.record_require_manage() from public, anon, authenticated;

revoke execute on function public.record_require_folder_access(uuid) from public, anon, authenticated;

revoke execute on function public.record_validate_measurement_month(uuid, timestamptz) from public, anon, authenticated;

revoke execute on function public.record_log(uuid, text, jsonb) from public, anon, authenticated;

revoke execute on function public.get_record_access() from public, anon, authenticated;

revoke execute on function public.list_record_access_users() from public, anon, authenticated;

revoke execute on function public.set_record_access(uuid, text) from public, anon, authenticated;

revoke execute on function public.list_record_months() from public, anon, authenticated;

revoke execute on function public.create_record_month(integer, integer) from public, anon, authenticated;

revoke execute on function public.list_record_folders(uuid) from public, anon, authenticated;

revoke execute on function public.create_record_folder(uuid, text, text, integer) from public, anon, authenticated;

revoke execute on function public.rename_record_folder(uuid, text) from public, anon, authenticated;

revoke execute on function public.delete_record_folder(uuid, text) from public, anon, authenticated;

revoke execute on function public.set_record_folder_password(uuid, text, boolean, integer) from public, anon, authenticated;

revoke execute on function public.unlock_record_folder(uuid, text) from public, anon, authenticated;

revoke execute on function public.close_record_folder(uuid) from public, anon, authenticated;

revoke execute on function public.list_record_beneficiaries(uuid) from public, anon, authenticated;

revoke execute on function public.add_record_beneficiary(uuid, text, text) from public, anon, authenticated;

revoke execute on function public.update_record_beneficiary(uuid, uuid, text, text) from public, anon, authenticated;

revoke execute on function public.remove_record_beneficiary(uuid, uuid) from public, anon, authenticated;

revoke execute on function public.list_health_measurements(uuid, uuid) from public, anon, authenticated;

revoke execute on function public.add_health_measurement(uuid, uuid, timestamptz, numeric, numeric, integer, integer, integer, integer) from public, anon, authenticated;

revoke execute on function public.update_health_measurement(uuid, uuid, timestamptz, numeric, numeric, integer, integer, integer, integer) from public, anon, authenticated;

revoke execute on function public.list_record_access_logs(uuid) from public, anon, authenticated;

grant execute on function public.get_record_access() to authenticated;

grant execute on function public.list_record_access_users() to authenticated;

grant execute on function public.set_record_access(uuid, text) to authenticated;

grant execute on function public.list_record_months() to authenticated;

grant execute on function public.create_record_month(integer, integer) to authenticated;

grant execute on function public.list_record_folders(uuid) to authenticated;

grant execute on function public.create_record_folder(uuid, text, text, integer) to authenticated;

grant execute on function public.rename_record_folder(uuid, text) to authenticated;

grant execute on function public.delete_record_folder(uuid, text) to authenticated;

grant execute on function public.set_record_folder_password(uuid, text, boolean, integer) to authenticated;

grant execute on function public.unlock_record_folder(uuid, text) to authenticated;

grant execute on function public.close_record_folder(uuid) to authenticated;

grant execute on function public.list_record_beneficiaries(uuid) to authenticated;

grant execute on function public.add_record_beneficiary(uuid, text, text) to authenticated;

grant execute on function public.update_record_beneficiary(uuid, uuid, text, text) to authenticated;

grant execute on function public.remove_record_beneficiary(uuid, uuid) to authenticated;

grant execute on function public.list_health_measurements(uuid, uuid) to authenticated;

grant execute on function public.add_health_measurement(uuid, uuid, timestamptz, numeric, numeric, integer, integer, integer, integer) to authenticated;

grant execute on function public.update_health_measurement(uuid, uuid, timestamptz, numeric, numeric, integer, integer, integer, integer) to authenticated;

grant execute on function public.list_record_access_logs(uuid) to authenticated;


do $$
declare
  v_counts record;
  v_actual record;
  v_function text;
  v_rpc text;
begin
  select * into v_counts from beneficiary_record_rename_counts;
  select
    (select count(*) from public.record_entitlements) as entitlements,
    (select count(*) from public.record_months) as months,
    (select count(*) from public.record_folders) as folders,
    (select count(*) from public.beneficiaries) as beneficiaries,
    (select count(*) from public.record_folder_beneficiaries) as memberships,
    (select count(*) from public.health_measurements) as measurements,
    (select count(*) from public.record_folder_sessions) as sessions,
    (select count(*) from public.record_folder_unlock_attempts) as unlock_attempts,
    (select count(*) from public.record_access_logs) as access_logs
  into v_actual;
  if v_actual is distinct from v_counts then
    raise exception 'RECORD_ROW_COUNT_CHANGED';
  end if;

  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'health%'
       and c.relname <> 'health_measurements'
  ) then
    raise exception 'LEGACY_RECORD_TABLE_REMAINS';
  end if;

  if exists (
    select 1 from pg_constraint
     where connamespace = 'public'::regnamespace and conname like 'health%'
       and conrelid <> 'public.health_measurements'::regclass
  ) then
    raise exception 'LEGACY_RECORD_CONSTRAINT_REMAINS';
  end if;
  if exists (
    select 1 from pg_indexes
     where schemaname = 'public' and tablename <> 'health_measurements' and indexname like 'health%'
  ) then
    raise exception 'LEGACY_RECORD_INDEX_REMAINS';
  end if;
  if exists (
    select 1 from pg_trigger
     where tgrelid <> 'public.health_measurements'::regclass and tgname like 'health%'
  ) then
    raise exception 'LEGACY_RECORD_TRIGGER_REMAINS';
  end if;

  for v_function in
    select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
  loop
    if v_function like 'health%' and v_function not like 'health_measurements' then
      raise exception 'LEGACY_RECORD_FUNCTION_REMAINS: %', v_function;
    end if;
  end loop;

  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('record_access_role', 'record_log', 'list_record_beneficiaries')
       and (p.prosrc like '%health_folder%' or p.prosrc like '%health_student%' or p.prosrc like '%student_%')
  ) then
    raise exception 'STALE_RECORD_FUNCTION_BODY';
  end if;

  if exists (select 1 from public.record_folders where password_hash is not null and password_hash not like '$2a$%') then
    raise exception 'INVALID_FOLDER_PASSWORD_HASH';
  end if;
  if exists (
    select 1 from public.record_folder_beneficiaries fs
    join public.record_folders f on f.id = fs.folder_id
    join public.record_months m on m.id = f.month_id
    where fs.org_id <> f.org_id or f.org_id <> m.org_id
  ) then
    raise exception 'CROSS_ORG_MEMBERSHIP';
  end if;

  foreach v_rpc in array array[
    'get_record_access()', 'list_record_access_users()', 'set_record_access(uuid,text)',
    'list_record_months()', 'create_record_month(integer,integer)', 'list_record_folders(uuid)',
    'create_record_folder(uuid,text,text,integer)', 'rename_record_folder(uuid,text)',
    'delete_record_folder(uuid,text)', 'set_record_folder_password(uuid,text,boolean,integer)',
    'unlock_record_folder(uuid,text)', 'close_record_folder(uuid)', 'list_record_beneficiaries(uuid)',
    'add_record_beneficiary(uuid,text,text)', 'update_record_beneficiary(uuid,uuid,text,text)',
    'remove_record_beneficiary(uuid,uuid)', 'list_health_measurements(uuid,uuid)',
    'add_health_measurement(uuid,uuid,timestamptz,numeric,numeric,integer,integer,integer,integer)',
    'update_health_measurement(uuid,uuid,timestamptz,numeric,numeric,integer,integer,integer,integer)',
    'list_record_access_logs(uuid)'
  ] loop
    if not has_function_privilege('authenticated', v_rpc, 'EXECUTE')
       or has_function_privilege('anon', v_rpc, 'EXECUTE') then
      raise exception 'INVALID_RPC_GRANT: %', v_rpc;
    end if;
  end loop;
end;
$$;

commit;
