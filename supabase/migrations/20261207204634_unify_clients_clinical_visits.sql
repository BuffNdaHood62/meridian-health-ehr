-- Unified Clients: bridge WWW registry visits into folder-based beneficiary records.
-- Additive only: existing beneficiary, measurement, entitlement, folder-password,
-- session, and audit structures remain unchanged. Legacy applied migrations and
-- historical audit rows are preserved.

begin;

set local search_path = public, extensions;

create table if not exists public.clinical_visits (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organizations(id) on delete cascade,
  beneficiary_id  uuid not null,
  membership_id   uuid,
  folder_id       uuid,
  source          text not null check (source in ('www_registry', 'medical_review', 'supabase_patient', 'manual')),
  source_id       text check (source_id is null or length(btrim(source_id)) between 1 and 200),
  visit_at        timestamptz not null,
  facility        text check (facility is null or length(btrim(facility)) between 1 and 120),
  age_band        text check (age_band is null or length(btrim(age_band)) between 1 and 40),
  status          text check (status is null or length(btrim(status)) between 1 and 40),
  complaints      text check (complaints is null or length(complaints) <= 4000),
  allergies       text check (allergies is null or length(allergies) <= 4000),
  diagnosis       text check (diagnosis is null or length(diagnosis) <= 4000),
  vitals          jsonb not null default '{}'::jsonb check (jsonb_typeof(vitals) = 'object'),
  demographics    jsonb not null default '{}'::jsonb check (jsonb_typeof(demographics) = 'object'),
  consent         jsonb check (consent is null or jsonb_typeof(consent) = 'object'),
  payload         jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  recorded_by     uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, beneficiary_id)
    references public.beneficiaries(org_id, id) on delete cascade,
  foreign key (org_id, membership_id)
    references public.record_folder_beneficiaries(org_id, id) on delete cascade,
  foreign key (org_id, folder_id)
    references public.record_folders(org_id, id) on delete cascade,
  check ((membership_id is null) = (folder_id is null))
);

create unique index if not exists clinical_visits_source_key
  on public.clinical_visits (org_id, source, source_id)
  where source_id is not null;
create index if not exists clinical_visits_beneficiary_time_idx
  on public.clinical_visits (beneficiary_id, visit_at desc);
create index if not exists clinical_visits_membership_time_idx
  on public.clinical_visits (membership_id, visit_at desc);
create index if not exists clinical_visits_org_time_idx
  on public.clinical_visits (org_id, visit_at desc);

alter table public.clinical_visits enable row level security;
revoke all on public.clinical_visits from anon, authenticated;

alter table public.record_access_logs
  drop constraint if exists record_access_logs_action_check;
alter table public.record_access_logs
  add constraint record_access_logs_action_check check (action in (
    'month_create', 'folder_create', 'folder_rename', 'folder_delete',
    'password_set', 'password_removed', 'unlock_success', 'unlock_failed',
    'folder_close', 'beneficiary_add', 'beneficiary_update', 'beneficiary_remove',
    'student_add', 'student_update', 'student_remove',
    'measurement_add', 'measurement_update', 'visit_add', 'visit_import',
    'record_read', 'access_granted', 'access_revoked'
  ));

create or replace function public.list_record_visits(p_folder_id uuid, p_membership_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.record_require_view();
  perform public.record_require_folder_access(p_folder_id);
  if not exists (
    select 1
      from public.record_folder_beneficiaries fs
     where fs.id = p_membership_id
       and fs.folder_id = p_folder_id
       and fs.org_id = public.current_org_id()
  ) then
    raise exception 'BENEFICIARY_NOT_IN_FOLDER' using errcode = 'P0002';
  end if;

  perform public.record_log(p_folder_id, 'record_read',
    jsonb_build_object('view', 'visits', 'membership_id', p_membership_id));

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', v.id,
      'membership_id', v.membership_id,
      'beneficiary_id', v.beneficiary_id,
      'source', v.source,
      'source_id', v.source_id,
      'visit_at', v.visit_at,
      'facility', v.facility,
      'age_band', v.age_band,
      'status', v.status,
      'complaints', v.complaints,
      'allergies', v.allergies,
      'diagnosis', v.diagnosis,
      'vitals', v.vitals,
      'demographics', v.demographics,
      'consent', v.consent,
      'payload', v.payload,
      'recorded_by', v.recorded_by,
      'recorded_by_name', p.full_name,
      'created_at', v.created_at
    ) order by v.visit_at desc, v.created_at desc)
    from public.clinical_visits v
    left join public.profiles p on p.id = v.recorded_by
    where v.membership_id = p_membership_id
      and v.folder_id = p_folder_id
      and v.org_id = public.current_org_id()
  ), '[]'::jsonb);
end;
$$;

create or replace function public.add_record_visit(
  p_folder_id uuid,
  p_membership_id uuid,
  p_visit_at timestamptz,
  p_facility text default null,
  p_age_band text default null,
  p_status text default null,
  p_complaints text default null,
  p_allergies text default null,
  p_diagnosis text default null,
  p_vitals jsonb default '{}'::jsonb,
  p_demographics jsonb default '{}'::jsonb,
  p_consent jsonb default null,
  p_source text default 'manual',
  p_source_id text default null,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_beneficiary_id uuid;
  v_id uuid;
  v_inserted integer;
begin
  perform public.record_require_manage();
  perform public.record_require_folder_access(p_folder_id);

  select beneficiary_id into v_beneficiary_id
    from public.record_folder_beneficiaries
   where id = p_membership_id
     and folder_id = p_folder_id
     and org_id = public.current_org_id();
  if not found then
    raise exception 'BENEFICIARY_NOT_IN_FOLDER' using errcode = 'P0002';
  end if;

  if p_visit_at is null or p_visit_at > now() + interval '5 minutes' then
    raise exception 'INVALID_VISIT_TIME' using errcode = '22023';
  end if;
  if p_source is null or p_source not in ('www_registry', 'medical_review', 'supabase_patient', 'manual') then
    raise exception 'INVALID_VISIT_SOURCE' using errcode = '22023';
  end if;
  if p_vitals is null or jsonb_typeof(p_vitals) <> 'object'
     or p_demographics is null or jsonb_typeof(p_demographics) <> 'object'
     or p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or (p_consent is not null and jsonb_typeof(p_consent) <> 'object') then
    raise exception 'INVALID_VISIT_PAYLOAD' using errcode = '22023';
  end if;

  insert into public.clinical_visits (
    org_id, beneficiary_id, membership_id, folder_id, source, source_id,
    visit_at, facility, age_band, status, complaints, allergies, diagnosis,
    vitals, demographics, consent, payload, recorded_by
  ) values (
    public.current_org_id(), v_beneficiary_id, p_membership_id, p_folder_id,
    p_source, nullif(btrim(coalesce(p_source_id, '')), ''),
    p_visit_at, nullif(btrim(coalesce(p_facility, '')), ''),
    nullif(btrim(coalesce(p_age_band, '')), ''), nullif(btrim(coalesce(p_status, '')), ''),
    p_complaints, p_allergies, p_diagnosis,
    p_vitals, p_demographics, p_consent, p_payload, auth.uid()
  )
  on conflict (org_id, source, source_id) where source_id is not null do nothing
  returning id into v_id;
  get diagnostics v_inserted = row_count;

  if v_id is null then
    select id into v_id
      from public.clinical_visits
     where org_id = public.current_org_id()
       and source = p_source
       and source_id = nullif(btrim(coalesce(p_source_id, '')), '');
  end if;
  if v_id is null then
    raise exception 'VISIT_INSERT_FAILED' using errcode = 'P0001';
  end if;

  if v_inserted > 0 then
    perform public.record_log(p_folder_id,
      case when p_source = 'www_registry' then 'visit_import' else 'visit_add' end,
      jsonb_build_object(
        'visit_id', v_id,
        'membership_id', p_membership_id,
        'beneficiary_id', v_beneficiary_id,
        'source', p_source,
        'source_id', p_source_id,
        'visit_at', p_visit_at
      ));
  end if;

  return jsonb_build_object(
    'ok', true,
    'id', v_id,
    'membership_id', p_membership_id,
    'beneficiary_id', v_beneficiary_id,
    'inserted', v_inserted > 0
  );
end;
$$;

revoke execute on function public.list_record_visits(uuid, uuid)
  from public, anon, authenticated;
revoke execute on function public.add_record_visit(uuid, uuid, timestamptz, text, text, text, text, text, text, jsonb, jsonb, jsonb, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.list_record_visits(uuid, uuid) to authenticated;
grant execute on function public.add_record_visit(uuid, uuid, timestamptz, text, text, text, text, text, text, jsonb, jsonb, jsonb, text, text, jsonb)
  to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'clinical_visits' and c.relrowsecurity
  ) then
    raise exception 'CLINICAL_VISITS_RLS_NOT_ENABLED';
  end if;

  if has_table_privilege('anon', 'public.clinical_visits', 'SELECT')
     or has_table_privilege('authenticated', 'public.clinical_visits', 'SELECT') then
    raise exception 'CLINICAL_VISITS_DIRECT_GRANT_PRESENT';
  end if;

  if not has_function_privilege('authenticated', 'public.list_record_visits(uuid,uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.list_record_visits(uuid,uuid)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.add_record_visit(uuid,uuid,timestamptz,text,text,text,text,text,text,jsonb,jsonb,jsonb,text,text,jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'public.add_record_visit(uuid,uuid,timestamptz,text,text,text,text,text,text,jsonb,jsonb,jsonb,text,text,jsonb)', 'EXECUTE') then
    raise exception 'INVALID_VISIT_RPC_GRANT';
  end if;
end;
$$;

commit;
