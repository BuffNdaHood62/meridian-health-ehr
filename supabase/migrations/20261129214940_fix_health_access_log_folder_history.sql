-- Preserve audit history when a folder or month is deleted. A cascading
-- ON DELETE SET NULL is an UPDATE, so the append-only trigger rejected folder
-- deletion. Store the folder name as a snapshot and keep the historical UUID
-- without a foreign key.

drop trigger if exists health_access_logs_immutable on public.health_access_logs;

alter table public.health_access_logs
  add column if not exists folder_name text;

update public.health_access_logs l
   set folder_name = f.name
  from public.health_folders f
 where f.id = l.folder_id
   and l.folder_name is null;

alter table public.health_access_logs
  drop constraint if exists health_access_logs_folder_id_fkey;

create or replace function public.health_log(
  p_folder_id uuid,
  p_action text,
  p_detail jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_folder_name text;
begin
  if p_folder_id is not null then
    select name into v_folder_name from public.health_folders where id = p_folder_id;
  end if;
  insert into public.health_access_logs
    (org_id, folder_id, folder_name, user_id, action, detail)
  values
    (public.current_org_id(), p_folder_id, v_folder_name, auth.uid(), p_action,
     coalesce(p_detail, '{}'::jsonb));
  perform public.append_audit('health_' || p_action, 'health_folder',
    coalesce(p_folder_id::text, '-'), coalesce(p_detail, '{}'::jsonb)::text);
end;
$$;

revoke execute on function public.health_log(uuid, text, jsonb)
  from public, anon, authenticated;

create or replace function public.list_health_access_logs(p_folder_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', l.id,
      'folder_id', l.folder_id,
      'folder_name', coalesce(l.folder_name, f.name),
      'user_id', l.user_id,
      'user_name', p.full_name,
      'action', l.action,
      'detail', l.detail,
      'created_at', l.created_at
    ) order by l.created_at desc)
    from public.health_access_logs l
    left join public.health_folders f on f.id = l.folder_id
    left join public.profiles p on p.id = l.user_id
    where l.org_id = public.current_org_id()
      and (p_folder_id is null or l.folder_id = p_folder_id)
  ), '[]'::jsonb);
end;
$$;

revoke execute on function public.list_health_access_logs(uuid)
  from public, anon, authenticated;
grant execute on function public.list_health_access_logs(uuid) to authenticated;

create trigger health_access_logs_immutable
before update or delete on public.health_access_logs
for each row execute function public.forbid_mutation();
