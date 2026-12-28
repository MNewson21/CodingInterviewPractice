import { useEffect } from 'react';
import { useAuth } from '../../lib/auth';
import { useProblemsStore } from '../../stores/useProblemsStore';
import type { Problem } from '../../types/problem';

/** Shared empty list, so callers get a stable reference while there is nothing to show. */
const NONE: Problem[] = [];

/**
 * The current user's own problems, loading them if nobody has yet. Every reader goes
 * through here rather than the store, for two reasons:
 *
 * - The store outlives a sign-in or sign-out, so what it holds may belong to someone
 *   else. Checking the owner during render means the previous user's problems are never
 *   shown, not even for the one frame before an effect could clear them.
 * - `loaded` must mean "loaded for this user". A guest who opens a problem and then signs
 *   in has a store that finished loading, but as a guest.
 *
 * `loaded` is also true after a failure (see `error`), so waiting on it always ends.
 */
export function useCustomProblems(): { custom: Problem[]; loaded: boolean; error: string | null } {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  const ownerId = useProblemsStore((s) => s.ownerId);
  const custom = useProblemsStore((s) => s.custom);
  const loaded = useProblemsStore((s) => s.loaded);
  const error = useProblemsStore((s) => s.error);
  const load = useProblemsStore((s) => s.load);

  useEffect(() => {
    // Until the session lookup settles, a signed-in user looks like a guest.
    if (!authLoading) void load(userId);
  }, [authLoading, userId, load]);

  if (authLoading || ownerId !== userId) return { custom: NONE, loaded: false, error: null };
  return { custom, loaded, error };
}
