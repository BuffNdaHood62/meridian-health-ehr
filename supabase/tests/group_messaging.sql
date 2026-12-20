-- Staging-only verification harness for group messaging threads, recipient
-- search, broadcasts and participant-only RLS.
-- Run as postgres inside a transaction. Creates synthetic Auth users and
-- invented messages, then rolls everything back. Never run against real PHI.

begin;

insert into auth.users (
  id, instance_id, email, encrypted_password, raw_user_meta_data,
  email_confirmed_at, created_at, updated_at, role, aud
)
values
  (
    '99999999-9999-4999-8999-999999999981',
    '00000000-0000-0000-0000-000000000000',
    'msg-doctor-probe@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
    jsonb_build_object('full_name', 'Msg Doctor Probe', 'role', 'doctor'),
    now(), now(), now(), 'authenticated', 'authenticated'
  ),
  (
    '99999999-9999-4999-8999-999999999982',
    '00000000-0000-0000-0000-000000000000',
    'msg-nurse-probe@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
    jsonb_build_object('full_name', 'Msg Nurse Probe', 'role', 'nurse'),
    now(), now(), now(), 'authenticated', 'authenticated'
  ),
  (
    '99999999-9999-4999-8999-999999999983',
    '00000000-0000-0000-0000-000000000000',
    'msg-reception-probe@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
    jsonb_build_object('full_name', 'Msg Reception Probe', 'role', 'reception'),
    now(), now(), now(), 'authenticated', 'authenticated'
  ),
  (
    '99999999-9999-4999-8999-999999999984',
    '00000000-0000-0000-0000-000000000000',
    'msg-lab-probe@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
    jsonb_build_object('full_name', 'Msg Lab Probe', 'role', 'lab'),
    now(), now(), now(), 'authenticated', 'authenticated'
  ),
  (
    '99999999-9999-4999-8999-999999999985',
    '00000000-0000-0000-0000-000000000000',
    'msg-admin-probe@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
    jsonb_build_object('full_name', 'Msg Admin Probe', 'role', 'admin'),
    now(), now(), now(), 'authenticated', 'authenticated'
  ),
  (
    '99999999-9999-4999-8999-999999999986',
    '00000000-0000-0000-0000-000000000000',
    'msg-disabled-probe@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
    jsonb_build_object('full_name', 'Msg Disabled Probe', 'role', 'reception'),
    now(), now(), now(), 'authenticated', 'authenticated'
  );

-- Deactivated member: must never be offered as a recipient or broadcast member.
update public.profiles
   set disabled_at = now()
 where id = '99999999-9999-4999-8999-999999999986';

-- ---------------------------------------------------------------------------
-- Doctor: recipient search, direct/group/broadcast send, direct-insert denial
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999981","role":"authenticated","aud":"authenticated","session_id":"msg-doctor-probe-session"}';

do $test$
declare
  v_hits           jsonb;
  v_scopes         jsonb;
  v_direct         jsonb;
  v_group          jsonb;
  v_broadcast      jsonb;
  v_thread         uuid;
  v_msg            uuid;
  v_role_lab_count integer;
begin
  -- Autocomplete: case-insensitive partial match, excludes self + deactivated.
  select public.search_message_recipients('MSG', 10) into v_hits;
  if not exists (
    select 1 from jsonb_array_elements(v_hits) e
     where e->>'id' = '99999999-9999-4999-8999-999999999982'
       and e->>'name' = 'Msg Nurse Probe'
  ) then
    raise exception 'EXPECTED_NURSE_IN_SEARCH, got %', v_hits;
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_hits) e
     where e->>'id' in (
       '99999999-9999-4999-8999-999999999981',
       '99999999-9999-4999-8999-999999999986'
     )
  ) then
    raise exception 'EXPECTED_SELF_AND_DISABLED_EXCLUDED_FROM_SEARCH, got %', v_hits;
  end if;

  -- Role query finds the nurse; label/role match ranks and returns JSON.
  if not exists (
    select 1 from jsonb_array_elements(public.search_message_recipients('nurse', 10)) e
     where e->>'id' = '99999999-9999-4999-8999-999999999982'
  ) then
    raise exception 'EXPECTED_ROLE_QUERY_TO_FIND_NURSE';
  end if;

  -- Empty query and no-match query return [] (never null / never every user).
  if jsonb_array_length(public.search_message_recipients('', 10)) <> 0 then
    raise exception 'EXPECTED_EMPTY_SEARCH_FOR_BLANK_QUERY';
  end if;
  if jsonb_array_length(public.search_message_recipients('zzzz-no-such-member', 10)) <> 0 then
    raise exception 'EXPECTED_EMPTY_SEARCH_FOR_NO_MATCH';
  end if;

  -- Membership-role searches only surface eligible members; lab probe also has
  -- the messages.insert permission so it is searchable.
  if not exists (
    select 1 from jsonb_array_elements(public.search_message_recipients('lab', 10)) e
     where e->>'id' = '99999999-9999-4999-8999-999999999984'
  ) then
    raise exception 'EXPECTED_LAB_PROBE_IN_ROLE_SEARCH';
  end if;

  -- Broadcast audiences are server-offered and never include the caller.
  select public.list_message_broadcast_scopes() into v_scopes;
  if not exists (
    select 1 from jsonb_array_elements(v_scopes) e
     where e->>'scope' = 'all' and (e->>'member_count')::integer >= 4
  ) then
    raise exception 'EXPECTED_ALL_BROADCAST_SCOPE, got %', v_scopes;
  end if;
  select (e->>'member_count')::integer into v_role_lab_count
    from jsonb_array_elements(v_scopes) e
   where e->>'scope' = 'role:lab';
  if v_role_lab_count is null or v_role_lab_count < 1 then
    raise exception 'EXPECTED_LAB_BROADCAST_SCOPE, got %', v_scopes;
  end if;

  -- Direct message.
  select public.send_message(
    'Probe direct', 'Direct body', 'Normal', 'Staff',
    array['99999999-9999-4999-8999-999999999982'::uuid],
    null, null
  ) into v_direct;
  v_thread := (v_direct->>'thread_id')::uuid;
  v_msg := (v_direct->>'message_id')::uuid;
  if v_direct->>'broadcast' <> 'false' or (v_direct->>'recipient_count')::integer <> 1 then
    raise exception 'EXPECTED_DIRECT_SEND, got %', v_direct;
  end if;
  perform set_config('app.msg_direct_thread', v_thread::text, true);
  perform set_config('app.msg_direct_message', v_msg::text, true);

  -- Group message: two named recipients in one conversation.
  select public.send_message(
    'Probe group', 'Group body', 'High', 'Staff',
    array[
      '99999999-9999-4999-8999-999999999982'::uuid,
      '99999999-9999-4999-8999-999999999983'::uuid
    ],
    null, null
  ) into v_group;
  if (v_group->>'recipient_count')::integer <> 2 then
    raise exception 'EXPECTED_GROUP_SEND, got %', v_group;
  end if;
  perform set_config('app.msg_group_thread', (v_group->>'thread_id'), true);

  -- Broadcast to one role group.
  select public.send_message(
    'Probe broadcast', 'Broadcast body', 'Normal', 'Staff',
    '{}'::uuid[], 'role:lab', null
  ) into v_broadcast;
  if v_broadcast->>'broadcast' <> 'true'
     or (v_broadcast->>'recipient_count')::integer < 1 then
    raise exception 'EXPECTED_ROLE_BROADCAST, got %', v_broadcast;
  end if;
  if (v_broadcast->>'thread_id') in (v_thread::text, v_group->>'thread_id') then
    raise exception 'EXPECTED_BROADCAST_OWN_THREAD, got %', v_broadcast;
  end if;
  perform set_config('app.msg_broadcast_thread', (v_broadcast->>'thread_id'), true);

  -- Every broadcast scope is recorded on the thread for logic (not just UI).
  if not exists (
    select 1 from public.message_threads
     where id = (v_broadcast->>'thread_id')::uuid
       and is_broadcast
       and broadcast_scope = 'role:lab'
  ) then
    raise exception 'EXPECTED_BROADCAST_THREAD_FLAG';
  end if;

  -- Validation: empty list, deactivated account and unknown UUID all fail.
  begin
    perform public.send_message('Probe', 'Body', 'Normal', 'Staff', '{}'::uuid[], null, null);
    raise exception 'EXPECTED_NO_RECIPIENTS' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%NO_RECIPIENTS%' then raise; end if;
  end;
  begin
    perform public.send_message(
      'Probe', 'Body', 'Normal', 'Staff',
      array['99999999-9999-4999-8999-999999999986'::uuid], null, null
    );
    raise exception 'EXPECTED_DISABLED_RECIPIENT_DENIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%RECIPIENT_UNAVAILABLE%' then raise; end if;
  end;
  begin
    perform public.send_message(
      'Probe', 'Body', 'Normal', 'Staff',
      array['99999999-9999-4999-8999-999999999999'::uuid], null, null
    );
    raise exception 'EXPECTED_UNKNOWN_RECIPIENT_DENIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%RECIPIENT_UNAVAILABLE%' then raise; end if;
  end;
  begin
    perform public.send_message(
      'Probe', 'Body', 'Normal', 'Staff', '{}'::uuid[], 'role:not-a-role', null
    );
    raise exception 'EXPECTED_INVALID_SCOPE_DENIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%INVALID_BROADCAST_SCOPE%' then raise; end if;
  end;

  -- Direct client INSERT into public.messages is closed (RLS).
  begin
    insert into public.messages (
      org_id, thread_id, subject, body, from_profile, from_role,
      priority, category, recipient, read, sent
    ) values (
      public.current_org_id(), v_thread, 'Forged', 'Forged body',
      auth.uid(), 'Doctor', 'Normal', 'Staff', 'Msg Nurse Probe', true, true
    );
    raise exception 'EXPECTED_DIRECT_MESSAGE_INSERT_DENIED';
  exception
    when sqlstate '42501' then
      if sqlerrm not ilike '%row-level security%' then raise; end if;
  end;
end;
$test$;

-- ---------------------------------------------------------------------------
-- Non-participant (lab): cannot read, reply to, or mark another thread read,
-- and raw RLS hides the rows. The lab broadcast is visible to the lab member.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999984","role":"authenticated","aud":"authenticated","session_id":"msg-lab-probe-session"}';

do $test$
declare
  v_direct_thread    uuid := current_setting('app.msg_direct_thread', true)::uuid;
  v_direct_message   uuid := current_setting('app.msg_direct_message', true)::uuid;
  v_broadcast_thread uuid := current_setting('app.msg_broadcast_thread', true)::uuid;
  v_threads          jsonb;
begin
  if exists (select 1 from public.messages where id = v_direct_message) then
    raise exception 'EXPECTED_RLS_TO_HIDE_NONPARTICIPANT_MESSAGE';
  end if;
  if exists (select 1 from public.message_threads where id = v_direct_thread) then
    raise exception 'EXPECTED_RLS_TO_HIDE_NONPARTICIPANT_THREAD';
  end if;

  begin
    perform public.list_thread_messages(v_direct_thread, 50);
    raise exception 'EXPECTED_NONPARTICIPANT_READ_DENIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%FORBIDDEN%' then raise; end if;
  end;
  begin
    perform public.send_message(
      'Reply', 'Body', 'Normal', 'Staff', '{}'::uuid[], null, v_direct_thread
    );
    raise exception 'EXPECTED_NONPARTICIPANT_REPLY_DENIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%FORBIDDEN%' then raise; end if;
  end;
  begin
    perform public.mark_message_thread_read(v_direct_thread);
    raise exception 'EXPECTED_NONPARTICIPANT_MARK_READ_DENIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%FORBIDDEN%' then raise; end if;
  end;

  -- The lab is a participant in the role:lab broadcast and can read it.
  select public.list_message_threads(100) into v_threads;
  if not exists (
    select 1 from jsonb_array_elements(v_threads) e
     where e->>'id' = v_broadcast_thread::text
       and (e->>'is_broadcast')::boolean
       and e->>'broadcast_scope' = 'role:lab'
  ) then
    raise exception 'EXPECTED_LAB_TO_SEE_LAB_BROADCAST, got %', v_threads;
  end if;
  if jsonb_array_length(public.list_thread_messages(v_broadcast_thread, 50)->'messages') <> 1 then
    raise exception 'EXPECTED_LAB_BROADCAST_MESSAGE';
  end if;
end;
$test$;

-- ---------------------------------------------------------------------------
-- Non-participant reception: cannot see the lab broadcast thread in RLS.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999983","role":"authenticated","aud":"authenticated","session_id":"msg-reception-probe-session"}';

do $test$
declare
  v_broadcast_thread uuid := current_setting('app.msg_broadcast_thread', true)::uuid;
begin
  if exists (select 1 from public.message_threads where id = v_broadcast_thread) then
    raise exception 'EXPECTED_RECEPTION_NOT_TO_SEE_LAB_BROADCAST';
  end if;
  begin
    perform public.list_thread_messages(v_broadcast_thread, 50);
    raise exception 'EXPECTED_RECEPTION_BROADCAST_READ_DENIAL' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%FORBIDDEN%' then raise; end if;
  end;
end;
$test$;

-- ---------------------------------------------------------------------------
-- Nurse (participant): unread state, chronological thread read, mark-read,
-- reply into same thread, and reply cannot add new recipients.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999982","role":"authenticated","aud":"authenticated","session_id":"msg-nurse-probe-session"}';

do $test$
declare
  v_direct_thread uuid := current_setting('app.msg_direct_thread', true)::uuid;
  v_threads       jsonb;
  v_before        jsonb;
  v_after         jsonb;
  v_detail        jsonb;
  v_reply         jsonb;
begin
  select public.list_message_threads(100) into v_before;
  select e into v_before
    from jsonb_array_elements(v_before) e
   where e->>'id' = v_direct_thread::text;
  if v_before is null or (v_before->>'unread_count')::integer < 1 then
    raise exception 'EXPECTED_UNREAD_DIRECT_THREAD, got %', v_before;
  end if;

  select public.list_thread_messages(v_direct_thread, 50) into v_detail;
  if jsonb_array_length(v_detail->'messages') <> 1
     or v_detail->'messages'->0->>'body' <> 'Direct body' then
    raise exception 'EXPECTED_DIRECT_THREAD_DETAIL, got %', v_detail;
  end if;

  perform public.mark_message_thread_read(v_direct_thread);
  select e into v_after
    from jsonb_array_elements(public.list_message_threads(100)) e
   where e->>'id' = v_direct_thread::text;
  if (v_after->>'unread_count')::integer <> 0 then
    raise exception 'EXPECTED_UNREAD_CLEARED, got %', v_after;
  end if;

  -- Reply appends to the same thread but cannot alter its participants.
  begin
    perform public.send_message(
      'Subject ignored', 'Body', 'Normal', 'Staff',
      array['99999999-9999-4999-8999-999999999983'::uuid], null, v_direct_thread
    );
    raise exception 'EXPECTED_THREAD_APPEND_ONLY' using errcode = 'P0001';
  exception when others then
    if sqlerrm not like '%THREAD_APPEND_ONLY%' then raise; end if;
  end;
  select public.send_message(
    'Subject ignored', 'Nurse reply', 'Normal', 'Staff', '{}'::uuid[], null, v_direct_thread
  ) into v_reply;
  perform set_config('app.msg_nurse_reply', (v_reply->>'message_id'), true);
  if (v_reply->>'thread_id') <> v_direct_thread::text then
    raise exception 'EXPECTED_REPLY_SAME_THREAD, got %', v_reply;
  end if;

  select public.list_thread_messages(v_direct_thread, 50) into v_detail;
  if jsonb_array_length(v_detail->'messages') <> 2 then
    raise exception 'EXPECTED_TWO_MESSAGES_IN_THREAD, got %', v_detail;
  end if;
  if v_detail->'messages'->0->>'body' <> 'Direct body'
     or v_detail->'messages'->1->>'body' <> 'Nurse reply' then
    raise exception 'EXPECTED_CHRONOLOGICAL_THREAD, got %', v_detail;
  end if;
end;
$test$;

-- ---------------------------------------------------------------------------
-- Admin-only account: send allowed by the forward role_permissions grant.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"99999999-9999-4999-8999-999999999985","role":"authenticated","aud":"authenticated","session_id":"msg-admin-probe-session"}';

do $test$
declare
  v_sent jsonb;
begin
  if not public.role_allows('messages', 'insert') then
    raise exception 'EXPECTED_ADMIN_MESSAGES_INSERT_GRANT';
  end if;
  if not exists (
    select 1 from public.role_permissions
     where role_key = 'admin' and entity = 'messages' and action = 'insert'
  ) then
    raise exception 'EXPECTED_ADMIN_PERMISSION_ROW';
  end if;
  select public.send_message(
    'Admin probe', 'Admin direct', 'Normal', 'Staff',
    array['99999999-9999-4999-8999-999999999982'::uuid], null, null
  ) into v_sent;
  if (v_sent->>'recipient_count')::integer <> 1 then
    raise exception 'EXPECTED_ADMIN_SEND, got %', v_sent;
  end if;
end;
$test$;

set local role postgres;
rollback;
