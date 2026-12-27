-- Finish what 0003 intended: only the service role may touch the rate limiter.
--
-- 0003 revoked EXECUTE from `public`, but Supabase's default privileges grant EXECUTE on
-- every new function to `anon` and `authenticated` by name, and revoking from `public`
-- leaves a grant made to a named role in place. The function stayed callable by clients.
--
-- Safe to run at any time: the Edge Functions call it as service_role.
revoke all on function public.check_rate_limit(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, integer, integer) to service_role;
