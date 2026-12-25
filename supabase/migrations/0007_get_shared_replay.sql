-- Read one shared replay by id. Step 1 of 2; step 2 is 0008.
--
-- 0004 exposed shared sessions through an RLS policy. A policy can say which rows are
-- visible but not that the caller must already know the id, so shared sessions could be
-- listed, not just opened from a link. A function can require it: the id is its argument.
--
-- Run this BEFORE deploying the web app that calls it. It only adds something, so the
-- previous version of the app keeps working alongside it.
--
-- SECURITY DEFINER because the caller will have no access to the table itself. The column
-- list is therefore the whole of what a link-holder can see: never add user_id (the
-- owner's identity) or ai_review (private feedback) to it.
create or replace function public.get_shared_replay(p_session_id uuid)
returns table (
  id          uuid,
  problem_id  text,
  language    text,
  code        text,
  status      text,
  duration_ms integer,
  keystrokes  jsonb,
  created_at  timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.problem_id, s.language, s.code, s.status, s.duration_ms, s.keystrokes, s.created_at
  from public.sessions s
  where s.id = p_session_id and s.is_public;
$$;

revoke all on function public.get_shared_replay(uuid) from public;
grant execute on function public.get_shared_replay(uuid) to anon, authenticated;
