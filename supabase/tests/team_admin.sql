-- Staging-only verification harness for the Settings Team admin panel.
-- Run as postgres inside a transaction. Creates synthetic Auth users, rolls back.
-- Never run against real PHI.

begin;

insert into auth.users (
  id, instance_id, email, encrypted_password, raw_user_meta_data,
  email_confirmed_at, created_at, updated_at, role, aud
)
values
  (
    '99999999-9999-4999-8999-999999999991',
    '00000000-0000-0000-0000-000000000000',
    'team-admin-probe@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
    jsonb_build_object('full_name', 'Team Admin Probe', 'role', 'admin'),
    now(), now(), now(), 'authenticated', 'authenticated'
  ),
  (
    '99999999-9999-4999-8999-999999999992',
    '00000000-0000-0000-0000-000000000000',
    'team-member-probe@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
    jsonb_build_object('full_name', 'Team Member Probe', 'role', 'doctor'),
    now(), now(), now(), 'authenticated', 'authenticated'
  ),
  (
    '99999999-9999-4999-8999-999999999993',
    '00000000-0000-0000-0000-000000000000',
    'team-outsider-probe@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
    jsonb_build_object('full_name', 'Team Outsider Probe', 'role', 'doctor'),
    now(), now(), now(), 'authenticated', 'authenticated'
  );

insert into public.org_role_instances (org_id, role_key, slot_no, label, created_by)
select m.org_id, 'admin', 99, 'Team Probe Admin', null
  from public.org_memberships m
 where m.user_id = '99999999-9999-4999-8999-999999999991'
on conflict (org_id, role_key, slot_no) do nothing;

insert into public.role_assignments (org_id, membership_id, role_instance_id, assigned_by)
select m.org_id, m.id, i.id, null
  from public.org_memberships m
  join public.org_role_instances i on i.org_id = m.org_id and i.role_key = 'admin' and i.slot_no = 99
 where m.user_id = '99999999-9999-4999-8999-999999999991'
on conflict do nothing;

-- Admin lists the team and sees both members with their assignments.
set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999991","role":"authenticated","aud":"authenticated","session_id":"team-admin-probe-session"}';

do $test$
declare
  v_snapshot jsonb;
  v_member jsonb;
begin
  select public.list_team_members() into v_snapshot;
  select value into v_member
    from jsonb_array_elements(v_snapshot->'members') value
   where value->>'user_id' = '99999999-9999-4999-8999-999999999992';
  if v_member is null then raise exception 'EXPECTED_MEMBER_PROBE_IN_TEAM_LIST'; end if;
  if (v_member->>'full_name') <> 'Team Member Probe' then
    raise exception 'EXPECTED_MEMBER_NAME, got %', v_member;
  end if;
  if jsonb_array_length(v_snapshot->'free_slots') < 1 then
    raise exception 'EXPECTED_FREE_SLOTS, got %', v_snapshot;
  end if;
end;
$test$;

-- Admin suspends and reactivates the member; membership status reflects it.
do $test$
begin
  perform public.suspend_membership('99999999-9999-4999-8999-999999999992', true);
  if not exists (
    select 1 from public.org_memberships
     where user_id = '99999999-9999-4999-8999-999999999992' and status = 'suspended'
  ) then
    raise exception 'EXPECTED_SUSPENDED_MEMBERSHIP';
  end if;
  perform public.suspend_membership('99999999-9999-4999-8999-999999999992', false);
  if not exists (
    select 1 from public.org_memberships
     where user_id = '99999999-9999-4999-8999-999999999992' and status = 'active'
  ) then
    raise exception 'EXPECTED_REACTIVATED_MEMBERSHIP';
  end if;
end;
$test$;

-- Non-admin member cannot list the team.
set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999992","role":"authenticated","aud":"authenticated","session_id":"team-member-probe-session"}';

do $test$
begin
  begin
    perform public.list_team_members();
    raise exception 'EXPECTED_MEMBER_DENIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%FORBIDDEN%' then raise; end if;
  end;
end;
$test$;

-- Outsider with no admin role cannot list the team either.
set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999993","role":"authenticated","aud":"authenticated","session_id":"team-outsider-probe-session"}';

do $test$
begin
  begin
    perform public.list_team_members();
    raise exception 'EXPECTED_OUTSIDER_DENIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%FORBIDDEN%' then raise; end if;
  end;
end;
$test$;

set local role postgres;
rollback;
