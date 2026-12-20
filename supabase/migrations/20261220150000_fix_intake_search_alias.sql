-- Fix: search_intake_beneficiaries failed on every call with
--   missing FROM-clause entry for table "b"
-- because the inner subquery filtered on `b.full_name` / `b.registration_number`
-- before `b` existed: `b` is the alias of the subquery itself, not a table in
-- its FROM clause. The Dashboard intake search runs this RPC on mount, so the
-- raw PostgreSQL error was shown under "Find an existing client".
--
-- Forward migration only. The function keeps the same signature, return shape
-- and grants; the inner query now aliases `public.beneficiaries` and filters on
-- that alias.

begin;

set local search_path = public, extensions;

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
      select ben.id, ben.full_name, ben.registration_number, ben.demographics,
             ben.version, ben.updated_at
        from public.beneficiaries ben
       where ben.org_id = public.current_org_id()
         and (
           v_query = ''
           or lower(ben.full_name) like '%' || v_query || '%'
           or lower(coalesce(ben.registration_number, '')) like '%' || v_query || '%'
         )
       order by ben.updated_at desc
       limit 12
    ) b
  ), '[]'::jsonb);
end;
$$;

revoke execute on function public.search_intake_beneficiaries(text) from public, anon, authenticated;
grant execute on function public.search_intake_beneficiaries(text) to authenticated;

do $$
begin
  if has_function_privilege('anon', 'public.search_intake_beneficiaries(text)', 'EXECUTE') then
    raise exception 'ANON_INTAKE_SEARCH_GRANT_PRESENT';
  end if;
  if not has_function_privilege('authenticated', 'public.search_intake_beneficiaries(text)', 'EXECUTE') then
    raise exception 'AUTHENTICATED_INTAKE_SEARCH_GRANT_MISSING';
  end if;
end;
$$;

commit;
