-- Unified intake: one wizard writes beneficiary demographics + one clinical
-- encounter + consent + audit. The encounter is filed into a monthly folder so
-- the existing Clients module can display it; the beneficiary is still the
-- canonical owner (clinical_visits.beneficiary_id).
--
-- ponytail: "Unified intake" is an auto-created monthly folder used only so
-- today's folder-based Clients UI can show new encounters. When Clients becomes
-- patient-centric, drop the auto-folder and keep folder_id as an optional tag.

begin;

set local search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Beneficiary demographics (the stable person record)
-- ---------------------------------------------------------------------------

alter table public.beneficiaries
  add column if not exists demographics jsonb not null default '{}'::jsonb;
alter table public.beneficiaries
  add column if not exists version integer not null default 1;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.beneficiaries'::regclass
       and conname = 'beneficiaries_demographics_object'
  ) then
    alter table public.beneficiaries
      add constraint beneficiaries_demographics_object
      check (jsonb_typeof(demographics) = 'object');
  end if;
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.beneficiaries'::regclass
       and conname = 'beneficiaries_version_positive'
  ) then
    alter table public.beneficiaries
      add constraint beneficiaries_version_positive check (version >= 1);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Audit vocabulary for folder-less intake writes
-- ---------------------------------------------------------------------------

alter table public.record_access_logs
  drop constraint if exists record_access_logs_action_check;
alter table public.record_access_logs
  add constraint record_access_logs_action_check check (action in (
    'month_create', 'folder_create', 'folder_rename', 'folder_delete',
    'password_set', 'password_removed', 'unlock_success', 'unlock_failed',
    'folder_close', 'beneficiary_add', 'beneficiary_update', 'beneficiary_remove',
    'student_add', 'student_update', 'student_remove',
    'measurement_add', 'measurement_update', 'visit_add', 'visit_import',
    'record_read', 'access_granted', 'access_revoked',
    'intake_commit', 'demographics_update'
  ));

-- ---------------------------------------------------------------------------
-- 3. Search / create the person at the identity gate
-- ---------------------------------------------------------------------------

create or replace function public.search_intake_beneficiaries(p_query text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_query text := lower(btrim(coalesce(p_query, '')));
begin
  perform public.record_require_manage();

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', b.id,
      'full_name', b.full_name,
      'registration_number', b.registration_number,
      'demographics', b.demographics,
      'version', b.version
    ) order by lower(b.full_name))
    from (
      select id, full_name, registration_number, demographics, version, updated_at
        from public.beneficiaries
       where org_id = public.current_org_id()
         and (
           v_query = ''
           or lower(b.full_name) like '%' || v_query || '%'
           or lower(coalesce(b.registration_number, '')) like '%' || v_query || '%'
         )
       order by updated_at desc
       limit 12
    ) b
  ), '[]'::jsonb);
end;
$$;

create or replace function public.create_intake_beneficiary(
  p_full_name text,
  p_registration_number text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := btrim(coalesce(p_full_name, ''));
  v_number text := nullif(btrim(coalesce(p_registration_number, '')), '');
  v_id uuid;
  v_created boolean := false;
  v_row public.beneficiaries%rowtype;
begin
  perform public.record_require_manage();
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
    select id into v_id from public.beneficiaries
     where org_id = public.current_org_id()
       and lower(btrim(registration_number)) = lower(v_number);
  end if;
  if v_id is null then
    select id into v_id from public.beneficiaries
     where org_id = public.current_org_id()
       and lower(btrim(full_name)) = lower(v_name)
       and registration_number is null;
  end if;
  if v_id is null then
    insert into public.beneficiaries (org_id, full_name, registration_number, created_by, updated_by)
    values (public.current_org_id(), v_name, v_number, auth.uid(), auth.uid())
    returning id into v_id;
    v_created := true;
  elsif v_number is not null then
    update public.beneficiaries
       set registration_number = v_number, updated_by = auth.uid(), updated_at = now()
     where id = v_id and registration_number is null;
  end if;

  select * into v_row from public.beneficiaries
   where id = v_id and org_id = public.current_org_id();
  if not found then
    raise exception 'BENEFICIARY_NOT_FOUND' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'full_name', v_row.full_name,
    'registration_number', v_row.registration_number,
    'demographics', v_row.demographics,
    'version', v_row.version,
    'created', v_created
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Demographics autosave (optimistic version check)
-- ---------------------------------------------------------------------------

create or replace function public.save_beneficiary_demographics(
  p_beneficiary_id uuid,
  p_demographics jsonb,
  p_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_version integer;
begin
  perform public.record_require_manage();
  if p_demographics is null or jsonb_typeof(p_demographics) <> 'object' then
    raise exception 'INVALID_DEMOGRAPHICS' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.beneficiaries
     where id = p_beneficiary_id and org_id = public.current_org_id()
  ) then
    raise exception 'BENEFICIARY_NOT_FOUND' using errcode = 'P0002';
  end if;

  update public.beneficiaries
     set demographics = p_demographics,
         version = version + 1,
         updated_by = auth.uid(),
         updated_at = now()
   where id = p_beneficiary_id
     and org_id = public.current_org_id()
     and version = p_version
   returning version into v_version;

  if v_version is null then
    raise exception 'BENEFICIARY_VERSION_CONFLICT' using errcode = '40001';
  end if;

  perform public.record_log(null, 'demographics_update', jsonb_build_object(
    'beneficiary_id', p_beneficiary_id,
    'version', v_version
  ));

  return jsonb_build_object('ok', true, 'beneficiary_id', p_beneficiary_id, 'version', v_version);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Atomic commit: demographics patch + encounter + consent + audit
-- ---------------------------------------------------------------------------

create or replace function public.commit_intake(
  p_beneficiary_id uuid,
  p_visit_at timestamptz,
  p_facility text default null,
  p_status text default null,
  p_age_band text default null,
  p_complaints text default null,
  p_allergies text default null,
  p_diagnosis text default null,
  p_vitals jsonb default '{}'::jsonb,
  p_demographics jsonb default null,
  p_beneficiary_version integer default null,
  p_consent jsonb default null,
  p_idempotency_key text default null,
  p_folder_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_org uuid := public.current_org_id();
  v_idem text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_id uuid;
  v_existing_beneficiary uuid;
  v_membership_id uuid;
  v_folder_id uuid;
  v_month_id uuid;
  v_year integer;
  v_month integer;
  v_demographics jsonb;
  v_current_version integer;
  v_inserted integer := 0;
begin
  perform public.record_require_manage();
  if v_org is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_beneficiary_id is null then
    raise exception 'BENEFICIARY_REQUIRED' using errcode = '22023';
  end if;
  if p_visit_at is null or p_visit_at > now() + interval '5 minutes' then
    raise exception 'INVALID_VISIT_TIME' using errcode = '22023';
  end if;
  if coalesce(btrim(p_complaints), '') = '' and coalesce(btrim(p_diagnosis), '') = '' then
    raise exception 'VISIT_FINDINGS_REQUIRED' using errcode = '22023';
  end if;
  if p_vitals is null or jsonb_typeof(p_vitals) <> 'object'
     or (p_demographics is not null and jsonb_typeof(p_demographics) <> 'object')
     or p_consent is null or jsonb_typeof(p_consent) <> 'object' then
    raise exception 'INVALID_INTAKE_PAYLOAD' using errcode = '22023';
  end if;
  perform public.record_require_consent(p_consent);

  if v_idem is null then
    v_idem := gen_random_uuid()::text;
  end if;
  if length(v_idem) > 200 then
    raise exception 'INVALID_IDEMPOTENCY_KEY' using errcode = '22023';
  end if;

  select demographics, version into v_demographics, v_current_version
    from public.beneficiaries
   where id = p_beneficiary_id and org_id = v_org
   for update;
  if not found then
    raise exception 'BENEFICIARY_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- A retry of the same commit must return the first result, not write again.
  select id, beneficiary_id into v_id, v_existing_beneficiary
    from public.clinical_visits
   where org_id = v_org and source = 'manual' and source_id = v_idem;
  if found then
    if v_existing_beneficiary is distinct from p_beneficiary_id then
      raise exception 'IDEMPOTENCY_KEY_REUSED' using errcode = '22023';
    end if;
    return jsonb_build_object('ok', true, 'id', v_id, 'beneficiary_id', p_beneficiary_id, 'inserted', false);
  end if;

  if p_demographics is not null then
    if p_beneficiary_version is null or p_beneficiary_version <> v_current_version then
      raise exception 'BENEFICIARY_VERSION_CONFLICT' using errcode = '40001';
    end if;
    update public.beneficiaries
       set demographics = p_demographics,
           version = version + 1,
           updated_by = auth.uid(),
           updated_at = now()
     where id = p_beneficiary_id and org_id = v_org
     returning demographics into v_demographics;
  end if;

  if p_folder_id is not null then
    perform public.record_require_folder_access(p_folder_id);
    select id into v_folder_id from public.record_folders
     where id = p_folder_id and org_id = v_org;
    if not found then
      raise exception 'FOLDER_NOT_FOUND' using errcode = 'P0002';
    end if;
  else
    -- Keep the existing folder-based Clients UI usable until it becomes
    -- patient-centric. One system folder per visit month.
    v_year := extract(year from (p_visit_at at time zone 'UTC'))::integer;
    v_month := extract(month from (p_visit_at at time zone 'UTC'))::integer;
    perform pg_advisory_xact_lock(hashtextextended(
      v_org::text || ':intake:' || v_year::text || '-' || v_month::text, 0
    ));

    select id into v_month_id from public.record_months
     where org_id = v_org and record_year = v_year and record_month = v_month;
    if not found then
      insert into public.record_months (org_id, record_year, record_month, created_by)
      values (v_org, v_year, v_month, auth.uid())
      on conflict (org_id, record_year, record_month) do nothing;
      select id into v_month_id from public.record_months
       where org_id = v_org and record_year = v_year and record_month = v_month;
    end if;

    select id into v_folder_id from public.record_folders
     where org_id = v_org and month_id = v_month_id
       and lower(btrim(name)) = 'unified intake';
    if not found then
      insert into public.record_folders (org_id, month_id, name, created_by, updated_by)
      values (v_org, v_month_id, 'Unified intake', auth.uid(), auth.uid());
      select id into v_folder_id from public.record_folders
       where org_id = v_org and month_id = v_month_id
         and lower(btrim(name)) = 'unified intake';
    end if;
    if v_folder_id is null then
      raise exception 'INTAKE_FOLDER_UNAVAILABLE' using errcode = 'P0001';
    end if;
    perform public.record_require_folder_access(v_folder_id);
  end if;

  insert into public.record_folder_beneficiaries (org_id, folder_id, beneficiary_id, added_by)
  values (v_org, v_folder_id, p_beneficiary_id, auth.uid())
  on conflict (folder_id, beneficiary_id) do nothing
  returning id into v_membership_id;
  if v_membership_id is null then
    select id into v_membership_id from public.record_folder_beneficiaries
     where folder_id = v_folder_id and beneficiary_id = p_beneficiary_id;
  end if;

  insert into public.clinical_visits (
    org_id, beneficiary_id, membership_id, folder_id, source, source_id,
    visit_at, facility, age_band, status, complaints, allergies, diagnosis,
    vitals, demographics, consent, payload, recorded_by
  ) values (
    v_org, p_beneficiary_id, v_membership_id, v_folder_id, 'manual', v_idem,
    p_visit_at, nullif(btrim(coalesce(p_facility, '')), ''),
    nullif(btrim(coalesce(p_age_band, '')), ''), nullif(btrim(coalesce(p_status, '')), ''),
    p_complaints, p_allergies, p_diagnosis,
    p_vitals, coalesce(v_demographics, '{}'::jsonb), p_consent,
    jsonb_build_object('intake', true, 'schemaVersion', 1), auth.uid()
  )
  on conflict (org_id, source, source_id) where source_id is not null do nothing
  returning id into v_id;
  get diagnostics v_inserted = row_count;

  if v_id is null then
    select id, beneficiary_id into v_id, v_existing_beneficiary
      from public.clinical_visits
     where org_id = v_org and source = 'manual' and source_id = v_idem;
    if v_id is null or v_existing_beneficiary is distinct from p_beneficiary_id then
      raise exception 'VISIT_INSERT_FAILED' using errcode = 'P0001';
    end if;
  end if;

  if v_inserted > 0 then
    perform public.record_log(v_folder_id, 'intake_commit', jsonb_build_object(
      'visit_id', v_id,
      'beneficiary_id', p_beneficiary_id,
      'membership_id', v_membership_id,
      'idempotency_key', v_idem
    ));
  end if;

  return jsonb_build_object(
    'ok', true,
    'id', v_id,
    'beneficiary_id', p_beneficiary_id,
    'inserted', v_inserted > 0
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Grants: authenticated only, never anon
-- ---------------------------------------------------------------------------

revoke execute on function public.search_intake_beneficiaries(text) from public, anon, authenticated;
revoke execute on function public.create_intake_beneficiary(text, text) from public, anon, authenticated;
revoke execute on function public.save_beneficiary_demographics(uuid, jsonb, integer) from public, anon, authenticated;
revoke execute on function public.commit_intake(uuid, timestamptz, text, text, text, text, text, text, jsonb, jsonb, integer, jsonb, text, uuid) from public, anon, authenticated;

grant execute on function public.search_intake_beneficiaries(text) to authenticated;
grant execute on function public.create_intake_beneficiary(text, text) to authenticated;
grant execute on function public.save_beneficiary_demographics(uuid, jsonb, integer) to authenticated;
grant execute on function public.commit_intake(uuid, timestamptz, text, text, text, text, text, text, jsonb, jsonb, integer, jsonb, text, uuid) to authenticated;

do $$
begin
  if has_function_privilege('anon', 'public.commit_intake(uuid, timestamptz, text, text, text, text, text, text, jsonb, jsonb, integer, jsonb, text, uuid)', 'EXECUTE') then
    raise exception 'ANON_INTAKE_GRANT_PRESENT';
  end if;
end;
$$;

commit;
