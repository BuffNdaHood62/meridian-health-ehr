-- Consent gating for clinical writes.
-- Every episode written into a client's record (visit or measurement) must
-- carry a complete, timestamped consent: caregiver identified, required
-- permissions granted (care, data use, electronic records, child assent or
-- not applicable), and a method plus the person who took it.
-- Beneficiary identity rows and folder metadata are not clinical writes and
-- stay ungated.

begin;

set local search_path = public, extensions;

create or replace function public.record_consent_is_valid(p_consent jsonb)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_consent is not null
     and jsonb_typeof(p_consent) = 'object'
     and coalesce(length(btrim(p_consent->>'caregiverName')), 0) between 1 and 120
     and coalesce(length(btrim(p_consent->>'relationship')), 0) between 1 and 60
     and p_consent->>'method' in ('verbal_witnessed', 'signed_paper')
     and coalesce(length(btrim(p_consent->>'takenBy')), 0) between 1 and 120
     and p_consent->>'clinicalCare' = 'true'
     and p_consent->>'dataUse' = 'true'
     and p_consent->>'electronicRecords' = 'true'
     and p_consent->>'childAssent' = 'true'
     and coalesce(p_consent->>'recordedAt', '') <> '';
$$;

create or replace function public.record_require_consent(p_consent jsonb)
returns void
language plpgsql
set search_path = public
as $$
begin
  if not public.record_consent_is_valid(p_consent) then
    raise exception 'CONSENT_REQUIRED' using errcode = '42501';
  end if;
end;
$$;

revoke execute on function public.record_consent_is_valid(jsonb) from public, anon, authenticated;
revoke execute on function public.record_require_consent(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- add_record_visit: p_consent must be complete.
-- ---------------------------------------------------------------------------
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
  perform public.record_require_consent(p_consent);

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
        'visit_at', p_visit_at,
        'consent_recorded_at', p_consent->>'recordedAt'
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

-- ---------------------------------------------------------------------------
-- add_health_measurement: new p_consent argument (appended, defaulted, so the
-- named-argument callers stay valid).
-- ---------------------------------------------------------------------------
drop function if exists public.add_health_measurement(uuid, uuid, timestamptz, numeric, numeric, integer, integer, integer, integer);

create or replace function public.add_health_measurement(
  p_folder_id uuid,
  p_membership_id uuid,
  p_measured_at timestamptz default now(),
  p_temperature_c numeric default null,
  p_weight_kg numeric default null,
  p_bp_systolic integer default null,
  p_bp_diastolic integer default null,
  p_spo2 integer default null,
  p_heart_rate integer default null,
  p_consent jsonb default null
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
  perform public.record_require_consent(p_consent);

  insert into public.health_measurements
    (org_id, membership_id, measured_at, temperature_c, weight_kg, bp_systolic,
     bp_diastolic, spo2, heart_rate, recorded_by)
  values
    (public.current_org_id(), p_membership_id, p_measured_at, p_temperature_c, p_weight_kg,
     p_bp_systolic, p_bp_diastolic, p_spo2, p_heart_rate, auth.uid())
  returning id into v_id;

  perform public.record_log(p_folder_id, 'measurement_add', jsonb_build_object(
    'measurement_id', v_id, 'membership_id', p_membership_id, 'measured_at', p_measured_at,
    'consent_recorded_at', p_consent->>'recordedAt'));
  return jsonb_build_object('ok', true, 'id', v_id, 'membership_id', p_membership_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- update_health_measurement: a correction is still a clinical write.
-- ---------------------------------------------------------------------------
drop function if exists public.update_health_measurement(uuid, uuid, timestamptz, numeric, numeric, integer, integer, integer, integer);

create or replace function public.update_health_measurement(
  p_folder_id uuid,
  p_measurement_id uuid,
  p_measured_at timestamptz default null,
  p_temperature_c numeric default null,
  p_weight_kg numeric default null,
  p_bp_systolic integer default null,
  p_bp_diastolic integer default null,
  p_spo2 integer default null,
  p_heart_rate integer default null,
  p_consent jsonb default null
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
  perform public.record_require_consent(p_consent);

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
    'measurement_id', p_measurement_id, 'membership_id', v_membership_id,
    'consent_recorded_at', p_consent->>'recordedAt'));
  return jsonb_build_object('ok', true, 'id', p_measurement_id, 'membership_id', v_membership_id);
end;
$$;

-- Recreated functions get default EXECUTE for PUBLIC: revoke before granting.
revoke execute on function public.add_record_visit(uuid, uuid, timestamptz, text, text, text, text, text, text, jsonb, jsonb, jsonb, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.add_health_measurement(uuid, uuid, timestamptz, numeric, numeric, integer, integer, integer, integer, jsonb) from public, anon, authenticated;
revoke execute on function public.update_health_measurement(uuid, uuid, timestamptz, numeric, numeric, integer, integer, integer, integer, jsonb) from public, anon, authenticated;

grant execute on function public.add_record_visit(uuid, uuid, timestamptz, text, text, text, text, text, text, jsonb, jsonb, jsonb, text, text, jsonb) to authenticated;
grant execute on function public.add_health_measurement(uuid, uuid, timestamptz, numeric, numeric, integer, integer, integer, integer, jsonb) to authenticated;
grant execute on function public.update_health_measurement(uuid, uuid, timestamptz, numeric, numeric, integer, integer, integer, integer, jsonb) to authenticated;

do $$
begin
  if has_function_privilege('anon', 'public.record_consent_is_valid(jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'public.record_require_consent(jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'public.add_health_measurement(uuid,uuid,timestamptz,numeric,numeric,integer,integer,integer,integer,jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'public.update_health_measurement(uuid,uuid,timestamptz,numeric,numeric,integer,integer,integer,integer,jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'public.add_record_visit(uuid,uuid,timestamptz,text,text,text,text,text,text,jsonb,jsonb,jsonb,text,text,jsonb)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.add_health_measurement(uuid,uuid,timestamptz,numeric,numeric,integer,integer,integer,integer,jsonb)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.update_health_measurement(uuid,uuid,timestamptz,numeric,numeric,integer,integer,integer,integer,jsonb)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.add_record_visit(uuid,uuid,timestamptz,text,text,text,text,text,text,jsonb,jsonb,jsonb,text,text,jsonb)', 'EXECUTE') then
    raise exception 'CONSENT_GATE_GRANT_INVALID';
  end if;
end;
$$;

commit;
