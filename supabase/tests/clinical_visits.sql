-- Staging-only verification harness for unified clinical visits.
-- Run as postgres inside a transaction. It creates synthetic Auth users and
-- invented client data, then rolls everything back. Never run against real PHI.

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

-- Staff creates a January folder, adds a client, and records a visit twice
-- through the import source to prove dedupe.
set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999991","role":"authenticated","aud":"authenticated","session_id":"health-staff-probe-session"}';

do $test$
declare
  v_month uuid;
  v_folder uuid;
  v_membership uuid;
  v_first jsonb;
  v_second jsonb;
  v_count integer;
  v_last text;
begin
  select public.create_record_month(2026, 1)->>'id' into v_month;
  select public.create_record_folder(v_month, 'Visit Probe', null, 15)->>'id' into v_folder;
  perform set_config('app.visit_probe_folder', v_folder::text, true);
  select public.add_record_beneficiary(v_folder, 'Visit Probe Client', 'VISIT-001')->>'membership_id' into v_membership;
  perform set_config('app.visit_probe_membership', v_membership::text, true);

  select public.add_record_visit(
    v_folder, v_membership, '2026-01-12T09:00:00Z',
    'WWW Clinic Uyo', 'Above 20 years', 'Not admitted',
    'Follow-up cough', 'Dust triggers cough', 'Respiratory review',
    '{"tempC":36.9,"spo2Pct":97,"bpSys":118,"bpDia":76,"pulseBpm":80,"respRate":17,"weightKg":70.5,"heightCm":172}'::jsonb,
    '{"nextOfKin":"Probe Kin"}'::jsonb,
    '{"caregiverName":"Probe Kin","relationship":"Mother","method":"verbal_witnessed","takenBy":"Health Staff Probe"}'::jsonb,
    'www_registry', 'probe-visit-001', '{"wwwNumber":"VISIT-001"}'::jsonb
  ) into v_first;
  if (v_first->>'inserted')::boolean is not true then
    raise exception 'EXPECTED_FIRST_VISIT_INSERT, got %', v_first;
  end if;

  select public.add_record_visit(
    v_folder, v_membership, '2026-01-12T09:00:00Z',
    'WWW Clinic Uyo', 'Above 20 years', 'Not admitted',
    'Follow-up cough', 'Dust triggers cough', 'Respiratory review',
    '{"tempC":36.9,"spo2Pct":97,"bpSys":118,"bpDia":76,"pulseBpm":80,"respRate":17,"weightKg":70.5,"heightCm":172}'::jsonb,
    '{"nextOfKin":"Probe Kin"}'::jsonb,
    '{"caregiverName":"Probe Kin","relationship":"Mother","method":"verbal_witnessed","takenBy":"Health Staff Probe"}'::jsonb,
    'www_registry', 'probe-visit-001', '{"wwwNumber":"VISIT-001"}'::jsonb
  ) into v_second;
  if (v_second->>'inserted')::boolean is not false or v_second->>'id' <> v_first->>'id' then
    raise exception 'EXPECTED_DEDUPED_VISIT, got %', v_second;
  end if;

  select jsonb_array_length(public.list_record_visits(v_folder, v_membership)) into v_count;
  if v_count <> 1 then raise exception 'EXPECTED_ONE_VISIT, got %', v_count; end if;

  select coalesce((entries.item->>'measurement_count')::integer, 0), entries.item->>'last_measurement_at'
    into v_count, v_last
    from jsonb_array_elements(public.list_record_beneficiaries(v_folder)) as entries(item)
   where entries.item->>'membership_id' = v_membership::text;
  if v_count <> 1 then
    raise exception 'EXPECTED_VISIT_VITALS_READING_COUNT, got %', v_count;
  end if;
  if v_last is null or v_last not like '2026-01-12%' then
    raise exception 'EXPECTED_VISIT_VITALS_LAST_READING, got %', v_last;
  end if;
end;
$test$;

-- Viewer can read visits but cannot add one.
set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999992","role":"authenticated","aud":"authenticated","session_id":"health-viewer-probe-session"}';

do $test$
declare
  v_folder uuid;
  v_membership uuid;
begin
  v_folder := current_setting('app.visit_probe_folder', true)::uuid;
  v_membership := current_setting('app.visit_probe_membership', true)::uuid;
  if jsonb_array_length(public.list_record_visits(v_folder, v_membership)) <> 1 then
    raise exception 'EXPECTED_VIEWER_VISIT_READ';
  end if;
  begin
    perform public.add_record_visit(
      v_folder, v_membership, '2026-01-13T09:00:00Z',
      null, null, null, 'Forbidden visit', null, null,
      '{}'::jsonb, '{}'::jsonb, null, 'manual', null, '{}'::jsonb
    );
    raise exception 'EXPECTED_VIEWER_VISIT_WRITE_DENIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%FORBIDDEN%' then raise; end if;
  end;
end;
$test$;

-- Outsider with no entitlement cannot list visits.
set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999993","role":"authenticated","aud":"authenticated","session_id":"health-outsider-probe-session"}';

do $test$
declare
  v_folder uuid;
  v_membership uuid;
begin
  v_folder := current_setting('app.visit_probe_folder', true)::uuid;
  v_membership := current_setting('app.visit_probe_membership', true)::uuid;
  begin
    perform public.list_record_visits(v_folder, v_membership);
    raise exception 'EXPECTED_OUTSIDER_VISIT_DENIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%FORBIDDEN%' then raise; end if;
  end;
end;
$test$;

set local role postgres;
rollback;
