import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Difficulty, ProblemMeta } from '../../types/problem';

const difficultyColor: Record<Difficulty, string> = {
  easy: 'text-green-400',
  medium: 'text-yellow-400',
  hard: 'text-red-400',
};

/** The leading marker: solved, unfinished, or blank space that keeps titles aligned. */
function StatusMark({ solved, unfinished }: { solved: boolean; unfinished: boolean }) {
  const label = solved ? 'Solved' : unfinished ? 'Unfinished' : null;
  if (!label) return <span className="w-3 shrink-0" aria-hidden />;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="flex w-3 shrink-0 justify-center text-xs text-green-400"
    >
      {/* The dot is drawn rather than typed: the obvious glyphs (◐, ●) vary wildly in
          size between fonts, down to an invisible speck. */}
      {solved ? '✓' : <span className="h-2 w-2 rounded-full bg-amber-500" />}
    </span>
  );
}

/**
 * One problem in a list, shared by the catalog, the track pages and the user's own
 * problems so all three mark solved and unfinished problems the same way.
 *
 * The row itself always opens a clean attempt, whatever its state. An unfinished problem
 * additionally gets a Resume link to the attempt it was left at: unlike the review queue,
 * which exists to hand that attempt back, someone browsing the catalog may well want to
 * start over, so both are offered and neither is a surprise.
 *
 * The title link is stretched over the row by its `::after`, which keeps the whole row
 * clickable without nesting Resume inside another link (invalid HTML, and unreachable
 * for some screen readers). Resume and `actions` sit above that overlay.
 */
export function ProblemRow({
  problem,
  solved,
  resumeSessionId,
  position,
  tagCount = 0,
  actions,
}: {
  problem: ProblemMeta;
  solved: boolean;
  /** The attempt to resume; set only when the problem was attempted and never solved. */
  resumeSessionId?: string;
  /** 1-based place in an ordered track. Omitted for the unordered catalog. */
  position?: number;
  /** How many of the problem's tags to show. */
  tagCount?: number;
  /** Controls for managing the problem, after the difficulty. Only for ones the user owns. */
  actions?: ReactNode;
}) {
  return (
    <li
      className={`relative flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 hover:bg-zinc-900 ${
        solved ? 'bg-emerald-500/10' : ''
      }`}
    >
      {/* With `actions` there is too much for one line on a phone, so the title takes the
          first line there and the controls wrap to a second. */}
      <span
        className={`flex min-w-0 items-center gap-2 ${actions ? 'basis-full sm:flex-1 sm:basis-0' : 'flex-1'}`}
      >
        {position !== undefined && (
          <span className="mr-1 w-5 shrink-0 text-right text-xs text-zinc-600">{position}</span>
        )}
        <StatusMark solved={solved} unfinished={resumeSessionId !== undefined} />
        <Link
          to={`/session/${problem.id}`}
          className="font-medium after:absolute after:inset-0 after:content-['']"
        >
          {problem.title}
        </Link>
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-2">
        {problem.tags.slice(0, tagCount).map((t) => (
          <span
            key={t}
            className="hidden rounded bg-zinc-800 px-2 py-0.5 text-xs text-zinc-400 sm:inline"
          >
            {t}
          </span>
        ))}
        {resumeSessionId !== undefined && (
          <Link
            to={`/session/${problem.id}?session=${resumeSessionId}`}
            aria-label={`Resume ${problem.title}`}
            title="Reopen your last attempt"
            className="relative z-10 rounded bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-400 hover:bg-amber-500/25"
          >
            Resume
          </Link>
        )}
        <span className={`text-xs uppercase ${difficultyColor[problem.difficulty]}`}>
          {problem.difficulty}
        </span>
        {actions && <span className="relative z-10 ml-1 flex items-center gap-3">{actions}</span>}
      </span>
    </li>
  );
}
