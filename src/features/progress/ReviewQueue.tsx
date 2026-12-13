import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Difficulty, ProblemMeta } from '../../types/problem';
import type { SessionSummary } from '../../types/session';
import { buildReviewQueue, reviewIntervalDays, type ReviewItem } from './reviewQueue';

const difficultyColor: Record<Difficulty, string> = {
  easy: 'text-green-400',
  medium: 'text-yellow-400',
  hard: 'text-red-400',
};

/** Rows shown before the "Show all" toggle. Enough to act on, short enough to read. */
const PREVIEW_COUNT = 6;

/** "today" / "yesterday" / "5 days ago" - whole days, as the queue counts them. */
function agoLabel(days: number): string {
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

/** The one-line explanation under a row: why this problem is in the queue. */
function itemDetail(item: ReviewItem): string {
  if (item.reason === 'unfinished') {
    const attempted = `Attempted ${agoLabel(item.daysSince)}, not solved yet`;
    // The builder always names a session for an unfinished item, but the field is
    // nullable, so the promise is only made when there is something to resume - a row
    // must never offer your code back and then open an empty editor.
    return item.resumeSessionId ? `${attempted} - picks up your code` : attempted;
  }
  const solves = item.timesSolved === 1 ? 'Solved once' : `Solved ${item.timesSolved} times`;
  const overdue =
    item.daysOverdue === 0
      ? 'due now'
      : `${item.daysOverdue} ${item.daysOverdue === 1 ? 'day' : 'days'} overdue`;
  return `${solves}, last ${agoLabel(item.daysSince)} - ${overdue}`;
}

function ReviewRow({ item }: { item: ReviewItem }) {
  const unfinished = item.reason === 'unfinished';
  // Same shape of resume link as the home page's session history, which is the other
  // place an unfinished attempt is reopened.
  const to = item.resumeSessionId
    ? `/session/${item.problem.id}?session=${item.resumeSessionId}`
    : `/session/${item.problem.id}`;
  return (
    <li>
      <Link
        to={to}
        className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-zinc-900"
      >
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                unfinished
                  ? 'bg-amber-500/15 text-amber-300'
                  : 'bg-blue-500/15 text-blue-300'
              }`}
            >
              {unfinished ? 'Unfinished' : 'Due'}
            </span>
            <span className="truncate font-medium text-zinc-100">{item.problem.title}</span>
          </span>
          <span className="mt-0.5 block text-xs text-zinc-500">{itemDetail(item)}</span>
        </span>
        <span className={`shrink-0 text-xs uppercase ${difficultyColor[item.problem.difficulty]}`}>
          {item.problem.difficulty}
        </span>
      </Link>
    </li>
  );
}

/**
 * "Worth another go": the Progress page's worklist of problems to attempt again, ranked
 * by {@link buildReviewQueue} - unfinished attempts first, then solves that have aged
 * past their spacing interval.
 *
 * It reuses the session summaries the page already fetched rather than querying again,
 * so it costs no extra request. Unfinished rows link straight back into the attempt they
 * refer to (`?session=<id>`); due rows open a clean editor.
 *
 * An empty queue is a real result worth rendering (every attempt finished, nothing aged
 * out yet), not a reason to hide the section - but with no sessions at all there is
 * nothing to say, and the page shows its own empty state.
 */
export function ReviewQueue({
  sessions,
  catalog,
}: {
  sessions: SessionSummary[];
  catalog: ProblemMeta[];
}) {
  const [expanded, setExpanded] = useState(false);
  const queue = useMemo(() => buildReviewQueue(sessions, catalog), [sessions, catalog]);

  if (sessions.length === 0) return null;

  const shown = expanded ? queue : queue.slice(0, PREVIEW_COUNT);
  const hidden = queue.length - shown.length;

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-zinc-300">Worth another go</h2>
        {queue.length > 0 && (
          <span className="text-xs text-zinc-500">
            {queue.length} {queue.length === 1 ? 'problem' : 'problems'}
          </span>
        )}
      </div>
      <p className="mb-4 text-xs text-zinc-500">
        Attempts you never finished, plus solved problems you last saw long enough ago to
        be worth redoing - after {reviewIntervalDays(1)} days the first time, stretching
        to {reviewIntervalDays(4)} once you have solved one four times. Unfinished ones
        reopen the code you left behind; a problem that is due starts fresh, so you have
        to recall the solution rather than read it.
      </p>

      {queue.length === 0 ? (
        <p className="rounded-lg border border-zinc-800 px-4 py-5 text-center text-sm text-zinc-500">
          Nothing to redo right now - every problem you have attempted is solved and still
          recent. Check back in a few days.
        </p>
      ) : (
        <>
          <ul className="divide-y divide-zinc-800 rounded-lg border border-zinc-800">
            {shown.map((item) => (
              <ReviewRow key={item.problem.id} item={item} />
            ))}
          </ul>
          {(hidden > 0 || expanded) && (
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              className="mt-3 text-xs text-zinc-400 underline-offset-2 hover:text-zinc-200 hover:underline"
            >
              {expanded ? 'Show fewer' : `Show all ${queue.length}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}
