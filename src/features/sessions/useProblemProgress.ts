import { useEffect, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { problemProgress, type ProblemProgress } from './attempts';
import { listSessionSummaries } from './sessions.api';

/** Shared empty result, so guests get a stable reference across renders. */
const NO_PROGRESS: ProblemProgress = { solvedIds: new Set(), unfinished: new Map() };

/**
 * Returns which problems the signed-in user has solved, and which they attempted but
 * never solved (with the session to resume). Guests get empty collections. The single
 * source of per-problem state for the problem list, the user's own problems and the
 * tracks pages. A failed fetch just yields no markers - they are a non-critical
 * enhancement.
 *
 * Uses {@link listSessionSummaries} so drawing markers never downloads keystroke logs.
 */
export function useProblemProgress(): ProblemProgress {
  const { user } = useAuth();
  // Tagged with the user the progress was fetched for. Signing out (or switching
  // accounts) then falls back to the empty result by derivation, rather than by an
  // effect resetting state - which costs an extra render and, on a switch, briefly shows
  // the previous user's markers while the new fetch is in flight.
  const [loaded, setLoaded] = useState<{ userId: string; progress: ProblemProgress } | null>(null);

  useEffect(() => {
    if (!user) return;
    const userId = user.id;
    let cancelled = false;
    listSessionSummaries()
      .then((sessions) => {
        if (!cancelled) setLoaded({ userId, progress: problemProgress(sessions) });
      })
      .catch(() => {
        // Non-critical: leave the result empty so the page renders without markers.
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  return user && loaded?.userId === user.id ? loaded.progress : NO_PROGRESS;
}
