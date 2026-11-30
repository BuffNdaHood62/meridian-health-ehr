-- Staging-only verification harness for monthly beneficiary records.
-- Run as postgres inside a transaction. It creates synthetic Auth users and
-- invented beneficiary data, then rolls everything back. Never run against real PHI.

begin;

insert into auth.users (
  id, instance_id, email, encrypted_password, raw_user_meta_data,
  email_confirmed_at, created_at, updated_at, role, aud
)
values
  (
    '99999999-9999-4999-8999-999999999991',
    '00000000-0000-0000-0000-000000000000',
    'health-staff-probe@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
    jsonb_build_object('full_name', 'Health Staff Probe', 'role', 'doctor'),
    now(), now(), now(), 'authenticated', 'authenticated'
  ),
  (
    '99999999-9999-4999-8999-999999999992',
    '00000000-0000-0000-0000-000000000000',
    'health-viewer-probe@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
    jsonb_build_object('full_name', 'Health Viewer Probe', 'role', 'reception'),
    now(), now(), now(), 'authenticated', 'authenticated'
  ),
  (
    '99999999-9999-4999-8999-999999999993',
    '00000000-0000-0000-0000-000000000000',
    'health-outsider-probe@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
    jsonb_build_object('full_name', 'Health Outsider Probe', 'role', 'doctor'),
    now(), now(), now(), 'authenticated', 'authenticated'
  ),
  (
    '99999999-9999-4999-8999-999999999995',
    '00000000-0000-0000-0000-000000000000',
    'health-admin-probe@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
    jsonb_build_object('full_name', 'Health Admin Probe', 'role', 'admin'),
    now(), now(), now(), 'authenticated', 'authenticated'
  );

insert into public.record_entitlements (org_id, user_id, access_level, granted_by)
select m.org_id, m.user_id, 'health_staff', null
  from public.org_memberships m
 where m.user_id = '99999999-9999-4999-8999-999999999991'
on conflict do nothing;

insert into public.record_entitlements (org_id, user_id, access_level, granted_by)
select m.org_id, m.user_id, 'viewer', null
  from public.org_memberships m
 where m.user_id = '99999999-9999-4999-8999-999999999992'
on conflict do nothing;

insert into public.org_role_instances (org_id, role_key, slot_no, label, created_by)
select m.org_id, 'admin', 99, 'Health Probe Admin', null
  from public.org_memberships m
 where m.user_id = '99999999-9999-4999-8999-999999999995'
on conflict (org_id, role_key, slot_no) do nothing;

insert into public.role_assignments (org_id, membership_id, role_instance_id, assigned_by)
select m.org_id, m.id, i.id, null
  from public.org_memberships m
  join public.org_role_instances i on i.org_id = m.org_id and i.role_key = 'admin' and i.slot_no = 99
 where m.user_id = '99999999-9999-4999-8999-999999999995'
on conflict do nothing;

-- Staff creates January and a password-protected folder.
set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999991","role":"authenticated","aud":"authenticated","session_id":"health-staff-probe-session"}';

do $test$
declare
  v_month uuid;
  v_folder uuid;
begin
  select public.create_record_month(2026, 1)->>'id' into v_month;
  select public.create_record_folder(v_month, 'Playland', null, 15)->>'id' into v_folder;
end;
$test$;

set local role postgres;

-- Simulate the admin-only password RPC after staff created the empty folder.
update public.record_folders
   set password_hash = extensions.crypt('correct-horse-battery', extensions.gen_salt('bf', 12)),
       password_version = 1,
       password_updated_at = now()
 where name = 'Playland';
select set_config('app.probe_folder', (select id::text from public.record_folders where name = 'Playland'), true);

-- Admin can set, change and remove the folder password.
set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999995","role":"authenticated","aud":"authenticated","session_id":"health-admin-probe-session"}';

do $test$
declare
  v_folder uuid;
  v_result jsonb;
begin
  v_folder := current_setting('app.probe_folder', true)::uuid;
  select public.set_record_folder_password(v_folder, 'changed-password', false, 20) into v_result;
  if (v_result->>'password_protected')::boolean is not true or (v_result->>'session_timeout_minutes')::integer <> 20 then
    raise exception 'EXPECTED_PASSWORD_CHANGE';
  end if;
  select public.set_record_folder_password(v_folder, null, true, 20) into v_result;
  if (v_result->>'password_protected')::boolean is not false then
    raise exception 'EXPECTED_PASSWORD_REMOVAL';
  end if;
  select public.set_record_folder_password(v_folder, 'correct-horse-battery', false, 15) into v_result;
  if (v_result->>'password_protected')::boolean is not true then
    raise exception 'EXPECTED_PASSWORD_RESET';
  end if;
end;
$test$;

set local role postgres;

-- Viewer is rate limited after five wrong passwords.
set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999992","role":"authenticated","aud":"authenticated","session_id":"health-viewer-probe-session"}';

do $test$
declare
  v_folder uuid;
  v_result jsonb;
  i integer;
begin
  v_folder := current_setting('app.probe_folder', true)::uuid;
  begin
    perform public.list_record_beneficiaries(v_folder);
    raise exception 'EXPECTED_FOLDER_LOCK' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%FOLDER_LOCKED%' then raise; end if;
  end;
  for i in 1..6 loop
    select public.unlock_record_folder(v_folder, 'wrong-password') into v_result;
  end loop;
  if v_result->>'error' <> 'RATE_LIMITED' then
    raise exception 'EXPECTED_RATE_LIMIT, got %', v_result;
  end if;
end;
$test$;

set local role postgres;
delete from public.record_folder_unlock_attempts
 where user_id = '99999999-9999-4999-8999-999999999992';

-- Staff unlocks, adds a beneficiary and two readings. Viewer can read but not write.
set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999991","role":"authenticated","aud":"authenticated","session_id":"health-staff-probe-session"}';

do $test$
declare
  v_folder uuid;
  v_membership uuid;
  v_month2 uuid;
  v_folder2 uuid;
  v_membership2 uuid;
  v_delete_folder uuid;
  v_count integer;
begin
  v_folder := current_setting('app.probe_folder', true)::uuid;
  if (public.unlock_record_folder(v_folder, 'correct-horse-battery')->>'ok')::boolean is not true then
    raise exception 'EXPECTED_UNLOCK_SUCCESS';
  end if;

  select public.add_record_beneficiary(v_folder, 'Probe Child', 'PROBE-001')->>'membership_id' into v_membership;
  perform public.add_health_measurement(v_folder, v_membership, '2026-01-10T09:00:00Z', 36.7, 20.0, null, null, 98, 96);
  perform public.add_health_measurement(v_folder, v_membership, '2026-01-11T09:00:00Z', 36.8, 20.2, 100, 65, 98, 98);

  select jsonb_array_length(public.list_health_measurements(v_folder, v_membership)) into v_count;
  if v_count <> 2 then raise exception 'EXPECTED_TWO_READINGS, got %', v_count; end if;

  select public.create_record_month(2026, 2)->>'id' into v_month2;
  select public.create_record_folder(v_month2, 'February Class', null, 15)->>'id' into v_folder2;
  select public.add_record_beneficiary(v_folder2, 'Probe Child', 'PROBE-001')->>'membership_id' into v_membership2;
  perform public.add_health_measurement(v_folder2, v_membership2, '2026-02-10T09:00:00Z', 36.6, 20.1, null, null, 99, 94);

  select jsonb_array_length(public.list_health_measurements(v_folder2, v_membership2)) into v_count;
  if v_count <> 1 then raise exception 'EXPECTED_ONE_FEBRUARY_READING, got %', v_count; end if;
  select jsonb_array_length(public.list_health_measurements(v_folder, v_membership)) into v_count;
  if v_count <> 2 then raise exception 'EXPECTED_JANUARY_HISTORY_UNCHANGED, got %', v_count; end if;

  select public.create_record_folder(v_month2, 'Delete Probe', null, 15)->>'id' into v_delete_folder;
  perform public.delete_record_folder(v_delete_folder, 'Delete Probe');
  if exists (
    select 1 from jsonb_array_elements(public.list_record_folders(v_month2)) f
     where f.value->>'id' = v_delete_folder::text
  ) then
    raise exception 'EXPECTED_EMPTY_FOLDER_DELETE';
  end if;
end;
$test$;

set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999992","role":"authenticated","aud":"authenticated","session_id":"health-viewer-probe-session"}';

do $test$
declare
  v_folder uuid;
begin
  v_folder := current_setting('app.probe_folder', true)::uuid;
  if (public.unlock_record_folder(v_folder, 'correct-horse-battery')->>'ok')::boolean is not true then
    raise exception 'EXPECTED_VIEWER_UNLOCK';
  end if;
  if jsonb_array_length(public.list_record_beneficiaries(v_folder)) <> 1 then
    raise exception 'EXPECTED_VIEWER_READ';
  end if;
  begin
    perform public.add_record_beneficiary(v_folder, 'Forbidden Child', 'PROBE-002');
    raise exception 'EXPECTED_VIEWER_WRITE_DENIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%FORBIDDEN%' then raise; end if;
  end;
end;
$test$;

set local role postgres;

-- An outsider with no entitlement cannot list months.
set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999993","role":"authenticated","aud":"authenticated","session_id":"health-outsider-probe-session"}';

do $test$
begin
  begin
    perform public.list_record_months();
    raise exception 'EXPECTED_OUTSIDER_DENIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%FORBIDDEN%' then raise; end if;
  end;
end;
$test$;

set local role postgres;

-- Session expiry re-locks the folder and non-empty deletion is refused.
update public.record_folder_sessions
   set expires_at = now() - interval '1 minute'
 where user_id = '99999999-9999-4999-8999-999999999991';

set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999991","role":"authenticated","aud":"authenticated","session_id":"health-staff-probe-session"}';

do $test$
declare
  v_folder uuid;
begin
  v_folder := current_setting('app.probe_folder', true)::uuid;
  begin
    perform public.list_record_beneficiaries(v_folder);
    raise exception 'EXPECTED_EXPIRED_SESSION_LOCK' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%FOLDER_LOCKED%' then raise; end if;
  end;
  begin
    perform public.delete_record_folder(v_folder, 'Playland');
    raise exception 'EXPECTED_NON_EMPTY_DELETE_DENIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%FOLDER_NOT_EMPTY%' then raise; end if;
  end;
end;
$test$;

set local role postgres;
rollback;
