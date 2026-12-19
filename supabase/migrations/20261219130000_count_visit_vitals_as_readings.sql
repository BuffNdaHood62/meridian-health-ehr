-- Reading counts/history include clinical visit vitals.
--
-- Unified intake and WWW imports write vitals to `clinical_visits`, while the
-- Clients summary previously counted only `health_measurements`. A client with
-- recorded intake vitals therefore appeared as "0 readings". Count readings
-- from both sources (only visits with at least one numeric vital) and use the
-- newest reading date across both.
--
-- Forward migration only: replaces `list_record_beneficiaries` with the same
-- return shape, so the client adapter is unchanged.

begin;

set local search_path = public, extensions;

create or replace function public.list_record_beneficiaries(p_folder_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.record_require_view();
  perform public.record_require_folder_access(p_folder_id);
  perform public.record_log(p_folder_id, 'record_read', jsonb_build_object('view', 'beneficiaries'));
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'membership_id', fs.id,
      'beneficiary_id', b.id,
      'full_name', b.full_name,
      'registration_number', b.registration_number,
      'folder_name', f.name,
      'measurement_count', coalesce(reading_counts.reading_count, 0),
      'last_measurement_at', reading_counts.last_reading_at
    ) order by lower(b.full_name))
    from public.record_folder_beneficiaries fs
    join public.beneficiaries b on b.id = fs.beneficiary_id
    join public.record_folders f on f.id = fs.folder_id
    left join lateral (
      select
        count(*)::int as reading_count,
        max(readings.reading_at) as last_reading_at
      from (
        select m.measured_at as reading_at
          from public.health_measurements m
         where m.membership_id = fs.id
           and m.org_id = fs.org_id
        union all
        select v.visit_at
          from public.clinical_visits v
         where v.membership_id = fs.id
           and v.folder_id = fs.folder_id
           and v.org_id = fs.org_id
           and (
             jsonb_typeof(v.vitals->'tempC') = 'number'
             or jsonb_typeof(v.vitals->'spo2Pct') = 'number'
             or jsonb_typeof(v.vitals->'bpSys') = 'number'
             or jsonb_typeof(v.vitals->'bpDia') = 'number'
             or jsonb_typeof(v.vitals->'pulseBpm') = 'number'
             or jsonb_typeof(v.vitals->'respRate') = 'number'
             or jsonb_typeof(v.vitals->'weightKg') = 'number'
             or jsonb_typeof(v.vitals->'heightCm') = 'number'
           )
      ) readings
    ) reading_counts on true
    where fs.folder_id = p_folder_id and fs.org_id = public.current_org_id()
  ), '[]'::jsonb);
end;
$$;

revoke execute on function public.list_record_beneficiaries(uuid) from public, anon, authenticated;
grant execute on function public.list_record_beneficiaries(uuid) to authenticated;

commit;
