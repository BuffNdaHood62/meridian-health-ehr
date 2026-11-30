-- Session validity is enforced by health_folder_is_unlocked() using
-- expires_at > now(). The created_at comparison is redundant and rejects valid
-- server-issued sessions during upsert, so remove it.

alter table public.health_folder_sessions
  drop constraint if exists health_folder_sessions_check;
