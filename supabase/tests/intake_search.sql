-- Rolled-back harness for search_intake_beneficiaries (alias fix).
-- Run as postgres inside a transaction. Creates synthetic Auth users and
-- invented beneficiaries, then rolls everything back. Never real PHI.

begin;

insert into auth.users (
  id, instance_id, email, encrypted_password, raw_user_meta_data,
  email_confirmed_at, created_at, updated_at, role, aud
)
values (
  '99999999-9999-4999-8999-999999999971',
  '00000000-0000-0000-0000-000000000000',
  'intake-search-probe@example.invalid',
  '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
  jsonb_build_object('full_name', 'Intake Search Probe', 'role', 'doctor'),
  now(), now(), now(), 'authenticated', 'authenticated'
);

insert into public.record_entitlements (org_id, user_id, access_level, granted_by)
select m.org_id, m.user_id, 'health_staff', null
  from public.org_memberships m
 where m.user_id = '99999999-9999-4999-8999-999999999971'
on conflict do nothing;

insert into public.beneficiaries (org_id, full_name, registration_number)
select m.org_id, 'Intake Search Probe Alpha', 'INTAKE-SRCH-001'
  from public.org_memberships m
 where m.user_id = '99999999-9999-4999-8999-999999999971'
 limit 1;

insert into public.beneficiaries (org_id, full_name, registration_number)
select m.org_id, 'Intake Search Probe Beta', 'INTAKE-SRCH-002'
  from public.org_memberships m
 where m.user_id = '99999999-9999-4999-8999-999999999971'
 limit 1;

set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999971","role":"authenticated","aud":"authenticated","session_id":"intake-search-probe-session"}';

do $test$
declare
  v_all  jsonb;
  v_name jsonb;
  v_reg  jsonb;
  v_none jsonb;
begin
  -- The reported failure: even the empty-query call raised 42P01 before the fix.
  select public.search_intake_beneficiaries('') into v_all;
  if jsonb_typeof(v_all) <> 'array' then
    raise exception 'SEARCH_NOT_ARRAY';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_all) e
     where e->>'registration_number' = 'INTAKE-SRCH-001'
       and e->>'full_name' = 'Intake Search Probe Alpha'
  ) then
    raise exception 'SEARCH_EMPTY_QUERY_MISSED_ALPHA';
  end if;

  select public.search_intake_beneficiaries('alpha') into v_name;
  if not exists (
    select 1 from jsonb_array_elements(v_name) e
     where e->>'full_name' = 'Intake Search Probe Alpha'
  ) then
    raise exception 'SEARCH_NAME_MISSED_ALPHA';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_name) e
     where e->>'full_name' = 'Intake Search Probe Beta'
  ) then
    raise exception 'SEARCH_NAME_LEAKED_BETA';
  end if;

  select public.search_intake_beneficiaries('srch-002') into v_reg;
  if not exists (
    select 1 from jsonb_array_elements(v_reg) e
     where e->>'full_name' = 'Intake Search Probe Beta'
  ) then
    raise exception 'SEARCH_REGISTRATION_MISSED_BETA';
  end if;

  select public.search_intake_beneficiaries('no-such-client-zzz') into v_none;
  if jsonb_array_length(v_none) <> 0 then
    raise exception 'SEARCH_NO_MATCH_NOT_EMPTY';
  end if;
end;
$test$;

rollback;
