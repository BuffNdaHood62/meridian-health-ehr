-- Intake folder picker + temporary folder unlock window.
--
-- 1. `commit_intake` already accepts p_folder_id; add a searchable all-months
--    folder list so the intake wizard can reuse an existing folder instead of
--    creating another one.
-- 2. Unlock sessions already expire server-side after session_timeout_minutes.
--    Expose the exact expiry so the UI can show a countdown/resume after refresh,
--    record duration in the unlock audit event, and let an administrator choose
--    the organisation default for new folders.

begin;

set local search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Organisation default unlock duration (admin-configurable, 5..120 min)
-- ---------------------------------------------------------------------------

alter table public.organizations
  add column if not exists folder_unlock_default_minutes integer not null default 15;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.organizations'::regclass
       and conname = 'organizations_folder_unlock_default_minutes_check'
  ) then
    alter table public.organizations
      add constraint organizations_folder_unlock_default_minutes_check
      check (folder_unlock_default_minutes between 5 and 120);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Current user's unlock expiry helper (drives countdown + resume on refresh)
-- ---------------------------------------------------------------------------

create or replace function public.record_folder_unlock_expires_at(p_folder_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select max(s.expires_at)
    from public.record_folder_sessions s
    join public.record_folders f on f.id = s.folder_id
   where s.folder_id = p_folder_id
     and s.user_id = auth.uid()
     and s.auth_session_id = coalesce(auth.jwt()->>'session_id', '')
     and s.password_version = f.password_version
     and s.expires_at > now();
$$;

create or replace function public.record_folder_is_unlocked(p_folder_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.record_folder_unlock_expires_at(p_folder_id) is not null;
$$;

-- ---------------------------------------------------------------------------
-- 3. Folder listing: add unlock expiry + all-months search for intake
-- ---------------------------------------------------------------------------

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
      'unlocked', u.expires_at is not null,
      'unlocked_until', u.expires_at,
      'session_timeout_minutes', f.session_timeout_minutes,
      'can_manage', public.record_access_can_manage(),
      'can_manage_password', public.is_admin()
    ) order by lower(f.name))
    from public.record_folders f
    left join lateral (
      select public.record_folder_unlock_expires_at(f.id) as expires_at
    ) u on true
    where f.month_id = p_month_id and f.org_id = public.current_org_id()
  ), '[]'::jsonb);
end;
$$;

create or replace function public.list_intake_folders(p_query text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_query text := lower(btrim(coalesce(p_query, '')));
begin
  -- Intake commits require record management; viewers cannot file encounters,
  -- so they do not get the picker list either.
  perform public.record_require_manage();

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', q.id,
      'month_id', q.month_id,
      'name', q.name,
      'year', q.record_year,
      'month', q.record_month,
      'beneficiary_count', q.beneficiary_count,
      'password_protected', q.password_protected,
      'unlocked', q.unlocked_until is not null,
      'unlocked_until', q.unlocked_until,
      'session_timeout_minutes', q.session_timeout_minutes,
      'created_at', q.created_at
    ))
    from (
      select
        f.id,
        f.month_id,
        f.name,
        m.record_year,
        m.record_month,
        (select count(*)::int from public.record_folder_beneficiaries fb where fb.folder_id = f.id) as beneficiary_count,
        f.password_hash is not null as password_protected,
        public.record_folder_unlock_expires_at(f.id) as unlocked_until,
        f.session_timeout_minutes,
        f.created_at
      from public.record_folders f
      join public.record_months m on m.id = f.month_id and m.org_id = f.org_id
      where f.org_id = public.current_org_id()
        and (
          v_query = ''
          or lower(f.name) like '%' || v_query || '%'
          or lower(f.id::text) like '%' || v_query || '%'
          or m.record_year::text like '%' || v_query || '%'
          or m.record_month::text like '%' || v_query || '%'
          or lower(to_char(make_date(m.record_year, m.record_month, 1), 'FMMonth YYYY')) like '%' || v_query || '%'
        )
      order by m.record_year desc, m.record_month desc, lower(f.name), f.id
      limit 100
    ) q
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Admin-configurable default unlock duration
-- ---------------------------------------------------------------------------

create or replace function public.get_record_security_settings()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_default integer;
begin
  -- Any record manager needs this to display the effective default and to
  -- initialize the folder-creation form; only set_* is admin-only.
  perform public.record_require_manage();
  select folder_unlock_default_minutes into v_default
    from public.organizations
   where id = public.current_org_id();
  if not found then
    raise exception 'ORG_NOT_FOUND' using errcode = 'P0002';
  end if;
  return jsonb_build_object('default_unlock_minutes', v_default);
end;
$$;

create or replace function public.set_record_security_settings(p_default_unlock_minutes integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid := public.current_org_id();
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_default_unlock_minutes is null or p_default_unlock_minutes not between 5 and 120 then
    raise exception 'INVALID_SESSION_TIMEOUT' using errcode = '22023';
  end if;
  update public.organizations
     set folder_unlock_default_minutes = p_default_unlock_minutes
   where id = v_org;
  if not found then
    raise exception 'ORG_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform public.append_audit('update', 'organizations', v_org::text,
    jsonb_build_object('folder_unlock_default_minutes', p_default_unlock_minutes)::text);
  return jsonb_build_object('ok', true, 'default_unlock_minutes', p_default_unlock_minutes);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Folder creation uses the org default when no explicit timeout is sent
-- ---------------------------------------------------------------------------

create or replace function public.create_record_folder(
  p_month_id uuid,
  p_name text,
  p_password text default null,
  p_session_timeout_minutes integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
  v_hash text;
  v_timeout integer;
begin
  perform public.record_require_manage();
  if coalesce(length(btrim(p_name)), 0) not between 1 and 80 then
    raise exception 'INVALID_FOLDER_NAME' using errcode = '22023';
  end if;
  if p_session_timeout_minutes is not null and p_session_timeout_minutes not between 5 and 120 then
    raise exception 'INVALID_SESSION_TIMEOUT' using errcode = '22023';
  end if;
  select folder_unlock_default_minutes into v_timeout
    from public.organizations
   where id = public.current_org_id();
  v_timeout := coalesce(p_session_timeout_minutes, v_timeout, 15);
  if v_timeout not between 5 and 120 then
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
       v_timeout, auth.uid(), auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'FOLDER_NAME_EXISTS' using errcode = '23505';
  end;

  perform public.record_log(v_id, 'folder_create', jsonb_build_object(
    'name', btrim(p_name),
    'password_protected', v_hash is not null,
    'session_timeout_minutes', v_timeout
  ));
  return jsonb_build_object('ok', true, 'id', v_id, 'name', btrim(p_name));
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Unlock audit detail includes duration (user/folder/time already on row)
-- ---------------------------------------------------------------------------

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
    perform public.record_log(p_folder_id, 'unlock_success', jsonb_build_object(
      'folder_id', p_folder_id,
      'folder_name', v_folder.name,
      'user_id', auth.uid(),
      'unlocked_at', now(),
      'expires_at', v_expires,
      'duration_minutes', v_folder.session_timeout_minutes
    ));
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

-- ---------------------------------------------------------------------------
-- 7. Grants: authenticated only, never anon
-- ---------------------------------------------------------------------------

revoke execute on function public.record_folder_unlock_expires_at(uuid) from public, anon, authenticated;
revoke execute on function public.record_folder_is_unlocked(uuid) from public, anon, authenticated;
revoke execute on function public.list_record_folders(uuid) from public, anon, authenticated;
revoke execute on function public.list_intake_folders(text) from public, anon, authenticated;
revoke execute on function public.get_record_security_settings() from public, anon, authenticated;
revoke execute on function public.set_record_security_settings(integer) from public, anon, authenticated;
revoke execute on function public.create_record_folder(uuid, text, text, integer) from public, anon, authenticated;
revoke execute on function public.unlock_record_folder(uuid, text) from public, anon, authenticated;

grant execute on function public.list_record_folders(uuid) to authenticated;
grant execute on function public.list_intake_folders(text) to authenticated;
grant execute on function public.get_record_security_settings() to authenticated;
grant execute on function public.set_record_security_settings(integer) to authenticated;
grant execute on function public.create_record_folder(uuid, text, text, integer) to authenticated;
grant execute on function public.unlock_record_folder(uuid, text) to authenticated;

do $$
begin
  if has_function_privilege('anon', 'public.list_intake_folders(text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.get_record_security_settings()', 'EXECUTE')
     or has_function_privilege('anon', 'public.set_record_security_settings(integer)', 'EXECUTE') then
    raise exception 'ANON_FOLDER_PICKER_GRANT_PRESENT';
  end if;
end;
$$;

notify pgrst, 'reload schema';

commit;
