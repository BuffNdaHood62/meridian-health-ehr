-- ============================================================================
-- 20261220120000_group_messaging.sql — conversation threads, participants,
-- recipient search and broadcasts on top of the existing public.messages store.
--
-- Model
--   message_threads      one conversation (1:1, group or broadcast)
--   thread_participants  who may read the conversation + their read watermark
--   messages.thread_id   every message belongs to exactly one conversation
--
-- Writes go through send_message(); direct INSERTs into public.messages are
-- closed (the old messages_write policy is dropped). Reads go through
-- list_message_threads()/list_thread_messages(), so a message is visible only
-- to its thread participants — not to every member of the workspace.
--
-- Additive + forward-only. Existing messages are backfilled into one thread
-- each so no one loses a message. The admin messages.insert grant is the fix
-- for the production "new row violates row-level security policy" send failure.
-- ============================================================================

begin;

set local search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Threads and participants
-- ---------------------------------------------------------------------------
create table if not exists public.message_threads (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organizations (id) on delete cascade,
  subject         text not null,
  is_broadcast    boolean not null default false,
  broadcast_scope text,
  created_by      uuid references public.profiles (id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists message_threads_org_updated_idx
  on public.message_threads (org_id, updated_at desc);

create table if not exists public.thread_participants (
  thread_id    uuid not null references public.message_threads (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  added_at     timestamptz not null default now(),
  last_read_at timestamptz,
  primary key (thread_id, user_id)
);
create index if not exists thread_participants_user_idx
  on public.thread_participants (user_id);

alter table public.messages
  add column if not exists thread_id uuid references public.message_threads (id) on delete cascade,
  -- Monotonic tiebreaker so messages sent within one transaction still sort in
  -- insertion order (timestamptz defaults to the transaction start time).
  add column if not exists insert_seq bigint generated always as identity;
create index if not exists messages_thread_created_idx
  on public.messages (thread_id, created_at, insert_seq);

-- ---------------------------------------------------------------------------
-- 2. Backfill legacy messages into threads
--
-- A legacy row has no thread and only a free-text recipient. Match that text
-- against a full name or email in the same org; when it does not resolve, keep
-- the old org-wide visibility by adding every active member as a participant.
-- Sender rows start read; recipients start unread.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  v_thread uuid;
  v_recipient uuid;
begin
  for r in
    select * from public.messages where thread_id is null order by created_at
  loop
    v_thread := gen_random_uuid();

    insert into public.message_threads (
      id, org_id, subject, is_broadcast, created_by, created_at, updated_at
    ) values (
      v_thread,
      r.org_id,
      coalesce(nullif(btrim(r.subject), ''), 'Message'),
      false,
      r.from_profile,
      coalesce(r.created_at, now()),
      coalesce(r.created_at, now())
    );

    if r.from_profile is not null then
      insert into public.thread_participants (thread_id, user_id, last_read_at)
      values (v_thread, r.from_profile, coalesce(r.created_at, now()))
      on conflict do nothing;
    end if;

    v_recipient := null;
    if r.recipient is not null and btrim(r.recipient) <> '' then
      select p.id into v_recipient
        from public.profiles p
        join public.org_memberships m
          on m.user_id = p.id and m.org_id = r.org_id and m.status = 'active'
       where p.verified and p.disabled_at is null
         and (
           lower(p.full_name) = lower(btrim(r.recipient))
           or lower(p.email) = lower(btrim(r.recipient))
         )
       limit 1;
    end if;

    if v_recipient is not null then
      insert into public.thread_participants (thread_id, user_id, last_read_at)
      values (v_thread, v_recipient, null)
      on conflict do nothing;
    else
      insert into public.thread_participants (thread_id, user_id, last_read_at)
      select v_thread, p.id, null
        from public.profiles p
        join public.org_memberships m
          on m.user_id = p.id and m.org_id = r.org_id and m.status = 'active'
       where p.verified and p.disabled_at is null
         and p.id <> coalesce(r.from_profile, '00000000-0000-0000-0000-000000000000'::uuid)
      on conflict do nothing;
    end if;

    update public.messages set thread_id = v_thread where id = r.id;
  end loop;
end;
$$;

alter table public.messages alter column thread_id set not null;

-- ---------------------------------------------------------------------------
-- 3. Admin send permission
--
-- 0010 seeded admin with '*' select plus identity writes only, while the
-- Compose button is visible to admins. This is the RLS failure the live app
-- reported: role_allows('messages','insert') was false for admin-only accounts.
-- ---------------------------------------------------------------------------
insert into public.role_permissions (role_key, entity, action)
values ('admin', 'messages', 'insert')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 4. RLS: participant-only reads, no direct message inserts
-- ---------------------------------------------------------------------------
alter table public.message_threads enable row level security;
alter table public.thread_participants enable row level security;

drop policy if exists message_threads_read on public.message_threads;
create policy message_threads_read on public.message_threads
  for select using (
    org_id = public.current_org_id()
    and public.role_allows('messages', 'select')
    and exists (
      select 1
        from public.thread_participants tp
       where tp.thread_id = message_threads.id
         and tp.user_id = auth.uid()
    )
  );

-- Own row only. Co-participant names are returned by the SECURITY DEFINER
-- listing RPCs, which avoids a policy recursion between these two tables.
drop policy if exists thread_participants_read on public.thread_participants;
create policy thread_participants_read on public.thread_participants
  for select using (user_id = auth.uid());

drop policy if exists messages_read on public.messages;
create policy messages_read on public.messages
  for select using (
    org_id = public.current_org_id()
    and public.role_allows('messages', 'select')
    and exists (
      select 1
        from public.thread_participants tp
       where tp.thread_id = messages.thread_id
         and tp.user_id = auth.uid()
    )
  );

-- The old direct-insert policy let any sender inject a row into any org thread.
-- send_message() is the only writer now; without an insert policy the table
-- denies direct client inserts even though the INSERT privilege still exists.
drop policy if exists messages_write on public.messages;

revoke insert, update, delete, truncate
  on public.message_threads, public.thread_participants
  from anon, authenticated;
grant select
  on public.message_threads, public.thread_participants
  to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Internal helpers (not callable by client roles)
-- ---------------------------------------------------------------------------

-- Every active role key for a member, including the implicit owner admin.
create or replace function public.member_role_keys(p_user uuid, p_org uuid default null)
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
      join public.org_role_instances ri
        on ri.id = ra.role_instance_id and ri.status = 'active'
      join public.org_memberships m
        on m.id = ra.membership_id and m.status = 'active'
     where ra.org_id = coalesce(p_org, public.current_org_id())
       and m.user_id = p_user
       and ra.revoked_at is null
    union
    select 'admin'
      from public.organizations o
     where o.id = coalesce(p_org, public.current_org_id())
       and o.owner_user_id = p_user
       and o.status = 'active'
  ) role_set;
$$;

revoke execute on function public.member_role_keys(uuid, uuid) from public, anon, authenticated;

-- Active, verified, enabled workspace members whose roles may read messages.
-- This is the single definition of "messageable account": search, broadcast
-- targeting and explicit recipient validation all use it.
create or replace function public.message_eligible_members(p_org uuid)
returns table (user_id uuid, full_name text, email text, role_keys text[])
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id,
    coalesce(nullif(btrim(p.full_name), ''), p.email),
    p.email,
    public.member_role_keys(p.id, p_org)
  from public.org_memberships m
  join public.profiles p on p.id = m.user_id
  where m.org_id = p_org
    and m.status = 'active'
    and p.verified
    and p.disabled_at is null
    and exists (
      select 1
        from public.role_permissions rp
       where rp.role_key = any (public.member_role_keys(p.id, p_org))
         and rp.action = 'select'
         and rp.entity in ('messages', '*')
    );
$$;

revoke execute on function public.message_eligible_members(uuid) from public, anon, authenticated;

create or replace function public.is_thread_participant(p_thread uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.thread_participants tp
      join public.message_threads t on t.id = tp.thread_id
     where tp.thread_id = p_thread
       and tp.user_id = auth.uid()
       and t.org_id = public.current_org_id()
  );
$$;

revoke execute on function public.is_thread_participant(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Recipient autocomplete
-- ponytail: matches name, email/local-part and active role keys. profiles has
-- no username/department column yet; extend the predicate when one exists.
-- ---------------------------------------------------------------------------
create or replace function public.search_message_recipients(p_query text, p_limit integer default 8)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_org   uuid := public.current_org_id();
  v_q     text := lower(btrim(coalesce(p_query, '')));
  v_limit integer := least(greatest(coalesce(p_limit, 8), 1), 10);
begin
  if auth.uid() is null or v_org is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.role_allows('messages', 'insert') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if length(v_q) < 1 then
    return '[]'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', c.user_id,
        'name', c.full_name,
        'email', c.email,
        'roles', c.role_keys
      )
      order by c.rank, c.full_name
    )
    from (
      select c.user_id, c.full_name, c.email, c.role_keys, c.rank
      from (
        select
          e.user_id,
          e.full_name,
          e.email,
          e.role_keys,
          case
            when lower(e.full_name) = v_q then 0
            when lower(e.email) = v_q
              or lower(split_part(e.email, '@', 1)) = v_q then 1
            when position(v_q in lower(e.full_name)) = 1 then 2
            when position(v_q in lower(e.email)) = 1
              or position(v_q in lower(split_part(e.email, '@', 1))) = 1 then 3
            when position(v_q in lower(e.full_name)) > 0 then 4
            when position(v_q in lower(e.email)) > 0 then 5
            else 6
          end as rank
        from public.message_eligible_members(v_org) e
        where e.user_id <> auth.uid()
          and (
            position(v_q in lower(e.full_name)) > 0
            or position(v_q in lower(e.email)) > 0
            or exists (
              select 1 from unnest(e.role_keys) k
               where position(v_q in lower(k)) > 0
            )
          )
      ) c
      order by c.rank, c.full_name
      limit v_limit
    ) c
  ), '[]'::jsonb);
end;
$$;

revoke execute on function public.search_message_recipients(text, integer) from public, anon, authenticated;
grant execute on function public.search_message_recipients(text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Broadcast audiences
-- ponytail: audiences are 'all' and 'role:<role_key>'. There is no department
-- or facility column on profiles; add those scopes here and in
-- message_eligible_members() once a real grouping column exists.
-- ---------------------------------------------------------------------------
create or replace function public.list_message_broadcast_scopes()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_org uuid := public.current_org_id();
begin
  if auth.uid() is null or v_org is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.role_allows('messages', 'insert') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  return jsonb_build_array(
    jsonb_build_object(
      'scope', 'all',
      'label', 'All workspace members',
      'role_key', null,
      'member_count', (select count(*) from public.message_eligible_members(v_org))
    )
  ) || coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'scope', 'role:' || r.role_key,
        'label', case r.role_key
          when 'doctor' then 'Doctors'
          when 'nurse' then 'Nurses'
          when 'reception' then 'Reception'
          when 'admin' then 'Admins'
          when 'lab' then 'Lab'
          else initcap(r.role_key)
        end,
        'role_key', r.role_key,
        'member_count', r.member_count
      )
      order by r.role_key
    )
    from (
      select k as role_key, count(distinct e.user_id) as member_count
        from public.message_eligible_members(v_org) e
        cross join lateral unnest(e.role_keys) k
       group by k
    ) r
  ), '[]'::jsonb);
end;
$$;

revoke execute on function public.list_message_broadcast_scopes() from public, anon, authenticated;
grant execute on function public.list_message_broadcast_scopes() to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Send (direct, group, broadcast or reply into an existing thread)
-- ---------------------------------------------------------------------------
create or replace function public.send_message(
  p_subject text,
  p_body text,
  p_priority text default 'Normal',
  p_category text default 'Staff',
  p_recipient_ids uuid[] default '{}'::uuid[],
  p_broadcast_scope text default null,
  p_thread_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid        uuid := auth.uid();
  v_org        uuid := public.current_org_id();
  v_subject    text := btrim(coalesce(p_subject, ''));
  v_body       text := btrim(coalesce(p_body, ''));
  v_priority   text := coalesce(nullif(btrim(p_priority), ''), 'Normal');
  v_category   text := coalesce(nullif(btrim(p_category), ''), 'Staff');
  v_scope      text := nullif(btrim(coalesce(p_broadcast_scope, '')), '');
  v_role       text;
  v_role_label text;
  v_recipient_ids uuid[] := coalesce(p_recipient_ids, '{}'::uuid[]);
  v_recipients uuid[] := '{}'::uuid[];
  v_thread     uuid := p_thread_id;
  v_thread_row public.message_threads%rowtype;
  v_message    uuid;
  v_is_broadcast boolean := false;
  v_scope_label text;
  v_recipient_label text;
  v_recipient_count integer := 0;
begin
  if v_uid is null or v_org is null or not public.is_active_member() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.role_allows('messages', 'insert') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if v_subject = '' then
    raise exception 'SUBJECT_REQUIRED' using errcode = 'P0001';
  end if;
  if length(v_subject) > 200 then
    raise exception 'SUBJECT_TOO_LONG' using errcode = 'P0001';
  end if;
  if v_body = '' then
    raise exception 'BODY_REQUIRED' using errcode = 'P0001';
  end if;
  if length(v_body) > 8000 then
    raise exception 'BODY_TOO_LONG' using errcode = 'P0001';
  end if;
  if v_priority not in ('Normal', 'High', 'Urgent') then
    raise exception 'INVALID_PRIORITY' using errcode = 'P0001';
  end if;
  if v_category not in ('Patient', 'Lab', 'Referral', 'System', 'Staff') then
    raise exception 'INVALID_CATEGORY' using errcode = 'P0001';
  end if;

  select initcap(coalesce((public.current_role_keys())[1], 'Staff'))
    into v_role_label;

  if v_thread is not null then
    -- Reply: append to a conversation the caller already belongs to.
    if not public.is_thread_participant(v_thread) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    if v_scope is not null or coalesce(array_length(v_recipient_ids, 1), 0) > 0 then
      raise exception 'THREAD_APPEND_ONLY' using errcode = 'P0001';
    end if;

    select * into v_thread_row
      from public.message_threads
     where id = v_thread and org_id = v_org;
    if not found then
      raise exception 'THREAD_NOT_FOUND' using errcode = 'P0001';
    end if;

    v_subject := v_thread_row.subject;
    v_is_broadcast := v_thread_row.is_broadcast;

    if v_thread_row.is_broadcast then
      -- Large broadcast: the scope label is the display value; never aggregate
      -- the full participant list into the legacy recipient column.
      v_recipient_label := null;
    else
      select coalesce(string_agg(
               coalesce(nullif(btrim(p.full_name), ''), p.email), ', ' order by p.full_name
             ), '')
        into v_recipient_label
        from public.thread_participants tp
        join public.profiles p on p.id = tp.user_id
       where tp.thread_id = v_thread
         and tp.user_id <> v_uid;
    end if;

    v_recipient_count := greatest(
      (select count(*) from public.thread_participants where thread_id = v_thread) - 1,
      0
    );
  elsif v_scope is not null then
    -- Broadcast to the whole workspace or to one role group.
    v_is_broadcast := true;

    if v_scope = 'all' then
      v_scope_label := 'All workspace members';
      select coalesce(array_agg(e.user_id), '{}'::uuid[])
        into v_recipients
        from public.message_eligible_members(v_org) e
       where e.user_id <> v_uid;
    elsif v_scope like 'role:%' then
      v_role := substr(v_scope, 6);
      if v_role not in ('doctor', 'nurse', 'reception', 'admin', 'lab') then
        raise exception 'INVALID_BROADCAST_SCOPE' using errcode = 'P0001';
      end if;
      v_scope_label := case v_role
        when 'doctor' then 'Doctors'
        when 'nurse' then 'Nurses'
        when 'reception' then 'Reception'
        when 'admin' then 'Admins'
        when 'lab' then 'Lab'
        else initcap(v_role)
      end;
      select coalesce(array_agg(e.user_id), '{}'::uuid[])
        into v_recipients
        from public.message_eligible_members(v_org) e
       where e.user_id <> v_uid
         and v_role = any (e.role_keys);
    else
      raise exception 'INVALID_BROADCAST_SCOPE' using errcode = 'P0001';
    end if;

    if coalesce(array_length(v_recipients, 1), 0) = 0 then
      raise exception 'NO_RECIPIENTS' using errcode = 'P0001';
    end if;

    v_recipient_count := array_length(v_recipients, 1);
    v_recipient_label := v_scope_label;
  else
    -- Direct message / named group.
    if coalesce(array_length(v_recipient_ids, 1), 0) = 0 then
      raise exception 'NO_RECIPIENTS' using errcode = 'P0001';
    end if;

    -- Deactivated, unverified, out-of-workspace or role-less accounts fail
    -- closed instead of silently receiving nothing.
    if exists (
      select 1
        from unnest(v_recipient_ids) rid
       where rid <> v_uid
         and not exists (
           select 1 from public.message_eligible_members(v_org) e
            where e.user_id = rid
         )
    ) then
      raise exception 'RECIPIENT_UNAVAILABLE' using errcode = 'P0001';
    end if;

    select coalesce(array_agg(distinct rid), '{}'::uuid[])
      into v_recipients
      from unnest(v_recipient_ids) rid
     where rid <> v_uid
       and exists (
         select 1 from public.message_eligible_members(v_org) e
          where e.user_id = rid
       );

    if coalesce(array_length(v_recipients, 1), 0) = 0 then
      raise exception 'NO_RECIPIENTS' using errcode = 'P0001';
    end if;

    v_recipient_count := array_length(v_recipients, 1);

    select coalesce(string_agg(
             coalesce(nullif(btrim(p.full_name), ''), p.email), ', ' order by p.full_name
           ), '')
      into v_recipient_label
      from public.profiles p
     where p.id = any (v_recipients);

    -- Reuse the conversation for exactly this set of people (WhatsApp-style
    -- continuity), otherwise start a new one.
    select t.id into v_thread
      from public.message_threads t
     where t.org_id = v_org
       and not t.is_broadcast
       and (
         select array_agg(tp.user_id order by tp.user_id)
           from public.thread_participants tp
          where tp.thread_id = t.id
       ) = (
         select array_agg(pid order by pid)
           from unnest(array_append(v_recipients, v_uid)) pid
       )
     order by t.updated_at desc
     limit 1;
  end if;

  if v_thread is null then
    v_thread := gen_random_uuid();
    insert into public.message_threads (
      id, org_id, subject, is_broadcast, broadcast_scope, created_by
    ) values (
      v_thread,
      v_org,
      v_subject,
      v_is_broadcast,
      case when v_is_broadcast then v_scope else null end,
      v_uid
    );
  else
    select subject, is_broadcast
      into v_subject, v_is_broadcast
      from public.message_threads
     where id = v_thread;
  end if;

  insert into public.thread_participants (thread_id, user_id, last_read_at)
  select
    v_thread,
    participant,
    case when participant = v_uid then now() else null end
  from unnest(array_append(v_recipients, v_uid)) participant
  on conflict (thread_id, user_id) do update
    set last_read_at = case
      when excluded.user_id = v_uid then now()
      else thread_participants.last_read_at
    end;

  insert into public.messages (
    org_id, thread_id, subject, body, from_profile, from_role,
    priority, category, recipient, read, sent
  ) values (
    v_org, v_thread, v_subject, v_body, v_uid, v_role_label,
    v_priority, v_category, left(nullif(v_recipient_label, ''), 500), true, true
  )
  returning id into v_message;

  update public.message_threads
     set updated_at = now()
   where id = v_thread;

  perform public.append_audit(
    'message_sent',
    'messages',
    v_message::text,
    format(
      'thread=%s recipients=%s broadcast=%s',
      v_thread, v_recipient_count, v_is_broadcast
    )
  );

  return jsonb_build_object(
    'thread_id', v_thread,
    'message_id', v_message,
    'recipient_count', v_recipient_count,
    'broadcast', v_is_broadcast,
    'subject', v_subject
  );
end;
$$;

revoke execute on function public.send_message(text, text, text, text, uuid[], text, uuid)
  from public, anon, authenticated;
grant execute on function public.send_message(text, text, text, text, uuid[], text, uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Thread list + thread detail + read watermark
-- ---------------------------------------------------------------------------
create or replace function public.list_message_threads(p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_org   uuid := public.current_org_id();
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if auth.uid() is null or v_org is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.role_allows('messages', 'select') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(thread_row order by sort_at desc)
    from (
      select
        jsonb_build_object(
          'id', t.id,
          'subject', t.subject,
          'is_broadcast', t.is_broadcast,
          'broadcast_scope', t.broadcast_scope,
          'participant_count', (
            select count(*) from public.thread_participants tp2
             where tp2.thread_id = t.id
          ),
          'participants', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'id', pp.id,
                'name', coalesce(nullif(btrim(pp.full_name), ''), pp.email),
                'email', pp.email,
                'roles', public.member_role_keys(pp.id, t.org_id)
              )
              order by pp.full_name
            )
            from (
              select p.id, p.full_name, p.email
                from public.thread_participants tp2
                join public.profiles p on p.id = tp2.user_id
               where tp2.thread_id = t.id
               order by p.full_name
               limit 12
            ) pp
          ), '[]'::jsonb),
          'unread_count', (
            select count(*)
              from public.messages m
             where m.thread_id = t.id
               and m.from_profile is distinct from auth.uid()
               and (tp.last_read_at is null or m.created_at > tp.last_read_at)
          ),
          'sent_count', (
            select count(*) from public.messages m
             where m.thread_id = t.id and m.from_profile = auth.uid()
          ),
          'received_count', (
            select count(*) from public.messages m
             where m.thread_id = t.id and m.from_profile is distinct from auth.uid()
          ),
          'has_urgent', exists (
            select 1 from public.messages m
             where m.thread_id = t.id and m.priority = 'Urgent'
          ),
          'last_message', (
            select jsonb_build_object(
              'id', m.id,
              'subject', m.subject,
              'body', m.body,
              'recipient', m.recipient,
              'from_role', m.from_role,
              'sender_id', m.from_profile,
              'sender_name', coalesce(nullif(btrim(p.full_name), ''), p.email, m.from_role, 'System'),
              'created_at', m.created_at,
              'priority', m.priority,
              'category', m.category,
              'read', m.read
            )
            from public.messages m
            left join public.profiles p on p.id = m.from_profile
            where m.thread_id = t.id
            order by m.created_at desc, m.insert_seq desc
            limit 1
          ),
          'updated_at', t.updated_at
        ) as thread_row,
        coalesce(
          (select max(m.created_at) from public.messages m where m.thread_id = t.id),
          t.created_at
        ) as sort_at
      from public.message_threads t
      join public.thread_participants tp
        on tp.thread_id = t.id and tp.user_id = auth.uid()
      where t.org_id = v_org
      order by sort_at desc
      limit v_limit
    ) thread_rows
  ), '[]'::jsonb);
end;
$$;

revoke execute on function public.list_message_threads(integer) from public, anon, authenticated;
grant execute on function public.list_message_threads(integer) to authenticated;

create or replace function public.list_thread_messages(p_thread uuid, p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_org    uuid := public.current_org_id();
  v_limit  integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_thread public.message_threads%rowtype;
begin
  if auth.uid() is null or v_org is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.role_allows('messages', 'select') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.is_thread_participant(p_thread) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_thread
    from public.message_threads
   where id = p_thread and org_id = v_org;
  if not found then
    raise exception 'THREAD_NOT_FOUND' using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'id', v_thread.id,
    'subject', v_thread.subject,
    'is_broadcast', v_thread.is_broadcast,
    'broadcast_scope', v_thread.broadcast_scope,
    'participant_count', (
      select count(*) from public.thread_participants tp
       where tp.thread_id = v_thread.id
    ),
    'participants', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', pp.id,
          'name', coalesce(nullif(btrim(pp.full_name), ''), pp.email),
          'email', pp.email,
          'roles', public.member_role_keys(pp.id, v_org)
        )
        order by pp.full_name
      )
      from (
        select p.id, p.full_name, p.email
          from public.thread_participants tp
          join public.profiles p on p.id = tp.user_id
         where tp.thread_id = v_thread.id
         order by p.full_name
         limit 50
      ) pp
    ), '[]'::jsonb),
    'messages', coalesce((
      select jsonb_agg(msg order by created_at asc, insert_seq asc)
      from (
        select
          jsonb_build_object(
            'id', m.id,
            'subject', m.subject,
            'body', m.body,
            'recipient', m.recipient,
            'from_role', m.from_role,
            'sender_id', m.from_profile,
            'sender_name', coalesce(nullif(btrim(p.full_name), ''), p.email, m.from_role, 'System'),
            'created_at', m.created_at,
            'priority', m.priority,
            'category', m.category,
            'read', m.read
          ) as msg,
          m.created_at,
          m.insert_seq
        from public.messages m
        left join public.profiles p on p.id = m.from_profile
        where m.thread_id = v_thread.id
        order by m.created_at desc, m.insert_seq desc
        limit v_limit
      ) recent
    ), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.list_thread_messages(uuid, integer) from public, anon, authenticated;
grant execute on function public.list_thread_messages(uuid, integer) to authenticated;

create or replace function public.mark_message_thread_read(p_thread uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_read_at timestamptz := now();
begin
  if auth.uid() is null or public.current_org_id() is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.role_allows('messages', 'select') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.is_thread_participant(p_thread) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  update public.thread_participants
     set last_read_at = v_read_at
   where thread_id = p_thread
     and user_id = auth.uid();

  return jsonb_build_object('thread_id', p_thread, 'read_at', v_read_at);
end;
$$;

revoke execute on function public.mark_message_thread_read(uuid) from public, anon, authenticated;
grant execute on function public.mark_message_thread_read(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Migration assertions — refuse to commit on a partial backfill or a
--     missing admin grant.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from public.messages where thread_id is null) then
    raise exception 'MESSAGE_BACKFILL_INCOMPLETE';
  end if;
  if not exists (
    select 1 from public.role_permissions
     where role_key = 'admin' and entity = 'messages' and action = 'insert'
  ) then
    raise exception 'ADMIN_MESSAGE_INSERT_NOT_GRANTED';
  end if;
end;
$$;

commit;
