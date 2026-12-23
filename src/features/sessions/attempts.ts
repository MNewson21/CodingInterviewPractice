import type { SessionSummary } from '../../types/session';

/** What the saved sessions say about one problem. */
export interface AttemptSummary {
  timesSolved: number;
  /** Null when no session for this problem is solved, i.e. the problem is unfinished. */
  lastSolvedAt: Date | null;
  lastAttemptAt: Date;
  /** Id of the session at `lastAttemptAt`, so an unfinished problem can reopen it. */
  lastAttemptId: string;
}

/**
 * Folds a user's sessions into one {@link AttemptSummary} per problem id.
 *
 * This is the only place that decides which attempt is the newest and whether a problem
 * counts as finished. The review queue, the problem list and the track pages all read it,
 * so a problem cannot be "unfinished" on one page and not on another, or resume a
 * different attempt depending on where it was clicked.
 */
export function summarizeAttempts(sessions: SessionSummary[]): Map<string, AttemptSummary> {
  const byProblem = new Map<string, AttemptSummary>();

  for (const s of sessions) {
    const at = new Date(s.createdAt);
    // A row whose timestamp will not parse would otherwise poison every comparison it
    // touches with NaN; drop it rather than rank it.
    if (Number.isNaN(at.getTime())) continue;

    const solved = s.status === 'solved';
    const seen = byProblem.get(s.problemId);
    if (!seen) {
      byProblem.set(s.problemId, {
        timesSolved: solved ? 1 : 0,
        lastSolvedAt: solved ? at : null,
        lastAttemptAt: at,
        lastAttemptId: s.id,
      });
      continue;
    }
    if (solved) {
      seen.timesSolved += 1;
      if (!seen.lastSolvedAt || at > seen.lastSolvedAt) seen.lastSolvedAt = at;
    }
    // Strictly later only, so among sessions sharing a timestamp the first one in the
    // list wins - and the API hands them over newest-first.
    if (at > seen.lastAttemptAt) {
      seen.lastAttemptAt = at;
      seen.lastAttemptId = s.id;
    }
  }

  return byProblem;
}

/** Per-problem state for marking up a list of problems. */
export interface ProblemProgress {
  /** Problems with at least one solved session. */
  solvedIds: Set<string>;
  /**
   * Problems attempted but never solved, mapped to the newest attempt's session id.
   * Never overlaps `solvedIds`: a failed retry of a solved problem leaves it solved.
   */
  unfinished: Map<string, string>;
}

/** Splits a user's sessions into the solved and unfinished problems a list can mark. */
export function problemProgress(sessions: SessionSummary[]): ProblemProgress {
  // Read from the raw rows rather than the fold, which drops rows with an unreadable
  // timestamp: ranking needs the date, but having solved a problem does not depend on it.
  const solvedIds = new Set(
    sessions.filter((s) => s.status === 'solved').map((s) => s.problemId),
  );
  const unfinished = new Map<string, string>();
  for (const [problemId, attempt] of summarizeAttempts(sessions)) {
    if (!solvedIds.has(problemId)) unfinished.set(problemId, attempt.lastAttemptId);
  }
  return { solvedIds, unfinished };
}
