import type { ProblemMeta } from '../../types/problem';
import type { SessionSummary } from '../../types/session';

/** Why a problem is in the queue. */
export type ReviewReason =
  /** Attempted at least once, never solved. */
  | 'unfinished'
  /** Solved, but longer ago than the spacing ladder allows. */
  | 'due';

export interface ReviewItem {
  problem: ProblemMeta;
  reason: ReviewReason;
  /**
   * Whole calendar days since the session that put this problem in the queue - the last
   * attempt for `unfinished`, the last solve for `due`.
   */
  daysSince: number;
  /** Times the user has solved this problem. Always 0 for `unfinished`. */
  timesSolved: number;
  /** Days past the recommended interval. Always 0 for `unfinished`, which has no interval. */
  daysOverdue: number;
  /**
   * The saved session to reopen, or null to start from the starter code.
   *
   * Set for `unfinished` only, and it is the whole point of that reason: the row claims
   * your half-written approach is still worth picking up, so it reopens the most recent
   * attempt instead of throwing the code away. A `due` problem is deliberately redone
   * from scratch - handing back the solution you are trying to recall would defeat the
   * exercise.
   */
  resumeSessionId: string | null;
}

/**
 * Days to wait before a solved problem is worth redoing, indexed by how many times it
 * has been solved. A Leitner-style ladder: each repetition buys a longer gap, and the
 * fourth solve is treated as "known" and parked at two months.
 *
 * Difficulty deliberately does NOT modulate these. A hard problem you have solved twice
 * is better retained than an easy one you solved once, so repetition count already
 * carries the signal, and keeping one axis means the "due in 7 days" the UI shows is
 * explainable without a table.
 */
const INTERVAL_DAYS = [3, 7, 21, 60];

/** Days to wait after the `timesSolved`-th solve before the problem comes back round. */
export function reviewIntervalDays(timesSolved: number): number {
  if (timesSolved < 1) return INTERVAL_DAYS[0];
  return INTERVAL_DAYS[Math.min(timesSolved, INTERVAL_DAYS.length) - 1];
}

const MS_PER_DAY = 86_400_000;

/** Midnight-local of a date, as epoch ms. */
function startOfLocalDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * Whole calendar days from `from` to `now`, in the user's own timezone - so a session
 * saved at 23:00 yesterday is 1 day old, not 0, which is how someone reading "3 days
 * ago" expects it to count. Rounding the gap between two local midnights (rather than
 * dividing a raw ms delta) keeps 23- and 25-hour DST days at exactly one day.
 */
function calendarDaysSince(from: Date, now: Date): number {
  return Math.max(0, Math.round((startOfLocalDay(now) - startOfLocalDay(from)) / MS_PER_DAY));
}

/** What the sessions say about one problem. */
interface Attempted {
  timesSolved: number;
  lastSolvedAt: Date | null;
  lastAttemptAt: Date;
  /** Id of the session at `lastAttemptAt`, so an unfinished row can reopen that attempt. */
  lastAttemptId: string;
}

/**
 * Ranks the problems worth attempting again, most urgent first.
 *
 * Two things earn a place. An **unfinished** problem has sessions but no solved one -
 * the clearest signal in the data and the one the problem list cannot show, since an
 * abandoned attempt and an untouched problem both render without a checkmark, and it
 * carries a {@link ReviewItem.resumeSessionId} so the attempt is continued rather than
 * restarted. A **due** problem was solved longer ago than {@link reviewIntervalDays}
 * allows for its repetition count, and is started fresh. Anything solved recently enough
 * is left out: the queue is a short worklist, not another view of the catalog.
 *
 * Unfinished items outrank due ones, and within them the most recent attempt comes
 * first - momentum is worth more than age when the approach is still in your head.
 * Due items are ordered by how overdue they are. Ties break on problem id so the order
 * is stable across renders.
 *
 * Takes {@link SessionSummary}, so the Progress page's existing metadata-only fetch
 * covers this too and no keystroke log is downloaded to build a worklist.
 *
 * Problems with no catalog entry are skipped - a custom problem the user has since
 * deleted, or a built-in retired between the session being saved and now, has no title
 * or difficulty to render and no page left to link to.
 */
export function buildReviewQueue(
  sessions: SessionSummary[],
  catalog: ProblemMeta[],
  now: Date = new Date(),
): ReviewItem[] {
  const byProblem = new Map<string, Attempted>();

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

  const items: ReviewItem[] = [];
  const byId = new Map(catalog.map((p) => [p.id, p]));

  for (const [problemId, a] of byProblem) {
    const problem = byId.get(problemId);
    if (!problem) continue;

    if (!a.lastSolvedAt) {
      items.push({
        problem,
        reason: 'unfinished',
        daysSince: calendarDaysSince(a.lastAttemptAt, now),
        timesSolved: 0,
        daysOverdue: 0,
        resumeSessionId: a.lastAttemptId,
      });
      continue;
    }

    const daysSince = calendarDaysSince(a.lastSolvedAt, now);
    const daysOverdue = daysSince - reviewIntervalDays(a.timesSolved);
    if (daysOverdue < 0) continue;

    items.push({
      problem,
      reason: 'due',
      daysSince,
      timesSolved: a.timesSolved,
      daysOverdue,
      resumeSessionId: null,
    });
  }

  return items.sort((x, y) => {
    if (x.reason !== y.reason) return x.reason === 'unfinished' ? -1 : 1;
    if (x.reason === 'unfinished') {
      if (x.daysSince !== y.daysSince) return x.daysSince - y.daysSince;
    } else if (x.daysOverdue !== y.daysOverdue) {
      return y.daysOverdue - x.daysOverdue;
    }
    return x.problem.id < y.problem.id ? -1 : 1;
  });
}
