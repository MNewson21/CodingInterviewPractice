import { useMemo, useState } from 'react';
import type { Difficulty, ProblemMeta } from '../../types/problem';
import { useAuth } from '../../lib/auth';
import { useProblemProgress } from '../sessions/useProblemProgress';
import { ProblemRow } from './ProblemRow';

const DIFFICULTIES: Array<Difficulty | 'all'> = ['all', 'easy', 'medium', 'hard'];

/**
 * `unsolved` is everything without a solve, so it includes `unfinished`: the narrower
 * filter is for picking work back up, the wider one for finding something left to do.
 */
type Status = 'all' | 'unsolved' | 'unfinished' | 'solved';
const STATUSES: Status[] = ['all', 'unsolved', 'unfinished', 'solved'];

/**
 * The built-in problem catalog with search, difficulty filter, tag filter,
 * status filter, and per-problem solved/unfinished state. That state comes from
 * {@link useProblemProgress}, shared with the tracks pages; guests see the list without
 * markers and without the status filter.
 */
export function ProblemList({ problems }: { problems: ProblemMeta[] }) {
  const { user } = useAuth();
  const { solvedIds, unfinished } = useProblemProgress();
  const [query, setQuery] = useState('');
  const [difficulty, setDifficulty] = useState<Difficulty | 'all'>('all');
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set());
  const [showTags, setShowTags] = useState(false);
  const [status, setStatus] = useState<Status>('all');

  const allTags = useMemo(() => {
    const tags = new Set<string>();
    for (const p of problems) for (const t of p.tags) tags.add(t);
    return [...tags].sort();
  }, [problems]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return problems.filter((p) => {
      if (difficulty !== 'all' && p.difficulty !== difficulty) return false;
      if (status === 'solved' && !solvedIds.has(p.id)) return false;
      if (status === 'unsolved' && solvedIds.has(p.id)) return false;
      if (status === 'unfinished' && !unfinished.has(p.id)) return false;
      // Tag filter is AND: a problem must carry every selected tag.
      if (selectedTags.size > 0 && ![...selectedTags].every((t) => p.tags.includes(t)))
        return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [problems, query, difficulty, status, selectedTags, solvedIds, unfinished]);

  const solvedCount = useMemo(
    () => problems.filter((p) => solvedIds.has(p.id)).length,
    [problems, solvedIds],
  );
  // Counted over the catalog rather than taken from `unfinished.size`, which also holds
  // attempts at custom problems; those are marked in their own list.
  const unfinishedCount = useMemo(
    () => problems.filter((p) => unfinished.has(p.id)).length,
    [problems, unfinished],
  );

  const toggleTag = (tag: string) =>
    setSelectedTags((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });

  const hasActiveFilters =
    query.trim() !== '' || difficulty !== 'all' || status !== 'all' || selectedTags.size > 0;

  const clearFilters = () => {
    setQuery('');
    setDifficulty('all');
    setStatus('all');
    setSelectedTags(new Set());
  };

  return (
    <div>
      <div className="mb-4 rounded-xl border border-zinc-800 bg-zinc-900/40 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by title or tag…"
            aria-label="Search problems by title or tag"
            className="min-w-40 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          />
          <div className="flex items-center gap-1" role="group" aria-label="Filter by difficulty">
            {DIFFICULTIES.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDifficulty(d)}
                aria-pressed={difficulty === d}
                className={`rounded-md px-3 py-2 text-xs capitalize ${
                  difficulty === d
                    ? 'bg-zinc-700 text-zinc-100'
                    : 'bg-zinc-900 text-zinc-300 hover:text-zinc-100'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowTags((s) => !s)}
            className={`rounded-md px-3 py-2 text-xs ${
              selectedTags.size > 0
                ? 'bg-zinc-700 text-zinc-100'
                : 'bg-zinc-900 text-zinc-300 hover:text-zinc-100'
            }`}
            aria-expanded={showTags}
            aria-controls="tag-filter-panel"
          >
            Tags{selectedTags.size > 0 ? ` (${selectedTags.size})` : ''} {showTags ? '▾' : '▸'}
          </button>
        </div>

        {showTags && (
          <div
            id="tag-filter-panel"
            role="group"
            aria-label="Filter by tag"
            className="mt-2 flex flex-wrap gap-1.5 rounded-lg border border-zinc-800 p-2"
          >
            {allTags.map((t) => {
              const active = selectedTags.has(t);
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => toggleTag(t)}
                  aria-pressed={active}
                  className={`rounded px-2 py-0.5 text-xs ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'bg-zinc-800 text-zinc-300 hover:text-zinc-100'
                  }`}
                >
                  {t}
                </button>
              );
            })}
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          {user ? (
            <div className="flex items-center gap-1" role="group" aria-label="Filter by status">
              {STATUSES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatus(s)}
                  aria-pressed={status === s}
                  className={`rounded-md px-3 py-1.5 text-xs capitalize ${
                    status === s
                      ? 'bg-zinc-700 text-zinc-100'
                      : 'bg-zinc-900 text-zinc-300 hover:text-zinc-100'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-3 text-xs text-zinc-500">
            <span>
              Showing {filtered.length} of {problems.length}
              {user ? ` · ${solvedCount} solved` : ''}
              {unfinishedCount > 0 ? ` · ${unfinishedCount} unfinished` : ''}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="text-zinc-400 underline-offset-2 hover:text-zinc-200 hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="rounded-lg border border-zinc-800 px-4 py-6 text-center text-sm text-zinc-500">
          No problems match your search.
        </p>
      ) : (
        <ul className="divide-y divide-zinc-800 rounded-lg border border-zinc-800">
          {filtered.map((p) => (
            <ProblemRow
              key={p.id}
              problem={p}
              solved={solvedIds.has(p.id)}
              resumeSessionId={unfinished.get(p.id)}
              tagCount={2}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
