-- Remove direct table access to shared sessions. Step 2 of 2; step 1 is 0007.
--
-- Run this AFTER the web app that calls get_shared_replay() is live. The previous version
-- of the app reads shared replays straight from the table, so running this first breaks
-- every shared link until the deploy finishes.
--
-- Dropping the policy also closes a gap the column grants in 0004 did not cover: they
-- narrowed `anon` only, so a signed-in user could read every column of a shared row.
drop policy if exists "public shared sessions" on public.sessions;

-- With no policy left that could match a signed-out visitor, they need no access at all.
-- 0004 granted SELECT per column, and a table-level revoke covers column grants too.
revoke select on public.sessions from anon;
