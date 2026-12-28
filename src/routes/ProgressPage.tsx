import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ThemeSwitcher } from '../features/editor/ThemeSwitcher';
import { SiteFooter } from '../components/SiteFooter';
import { usePageTitle } from '../hooks/usePageTitle';
import { useAuth } from '../lib/auth';
import { listSessionSummaries } from '../features/sessions/sessions.api';
import { problems } from '../features/problems/problems.data';
import { useCustomProblems } from '../features/problems/useCustomProblems';
import { LANGUAGE_LABELS } from '../lib/languages';
import type { SessionSummary } from '../types/session';
import type { Difficulty } from '../types/problem';
import { computeProgressStats, formatDuration } from '../features/progress/progressStats';
import { ReviewQueue } from '../features/progress/ReviewQueue';

const difficultyBar: Record<Difficulty, string> = {
  easy: 'bg-green-500',
  medium: 'bg-yellow-500',
  hard: 'bg-red-500',
};

/** One headline number with a label, e.g. "12 / 38 · Problems solved". */
function StatCard({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
      <p className="text-2xl font-bold text-zinc-100">{value}</p>
      <p className="mt-1 text-xs text-zinc-400">{label}</p>
    </div>
  );
}

/** A labelled solved/total bar: one difficulty, or the user's own problems. */
function SolvedBar({
  label,
  solved,
  total,
  color,
}: {
  label: string;
  solved: number;
  total: number;
  color: string;
}) {
  const pct = total === 0 ? 0 : Math.round((solved / total) * 100);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-sm">
        <span className="inline-block text-zinc-300 first-letter:uppercase">{label}</span>
        <span className="text-zinc-500">
          {solved} / {total}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-zinc-800">
        <div
          className={`h-full rounded-full ${color} transition-all`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

/**
 * "Progress" page: aggregates the signed-in user's saved sessions into headline stats -
 * problems solved (overall and by difficulty), current daily streak, total practice
 * time, and language mix - and turns the same sessions into the review queue of what to
 * attempt again. Guests see a sign-in prompt. Linked from the home-page header and the
 * footer.
 *
 * One fetch feeds everything: {@link listSessionSummaries} is metadata-only, and both
 * {@link computeProgressStats} and {@link ReviewQueue} take that shape, so neither the
 * stats nor the queue pulls a keystroke log.
 */
export function ProgressPage() {
  usePageTitle('Progress');
  const { user, loading: authLoading } = useAuth();
  // Tagged with the user the fetch was made for. Signing out (or switching accounts)
  // then drops back to the loading state by derivation, rather than by an effect
  // resetting it - which costs an extra render and, on a switch, would leave the
  // previous user's sessions (or their error) on screen.
  const [loaded, setLoaded] = useState<{
    userId: string;
    sessions: SessionSummary[] | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (!user) return;
    const userId = user.id;
    let cancelled = false;
    listSessionSummaries()
      .then((s) => {
        if (!cancelled) setLoaded({ userId, sessions: s, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setLoaded({
            userId,
            sessions: null,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const current = user && loaded?.userId === user.id ? loaded : null;
  const sessions = current?.sessions ?? null;
  const error = current?.error ?? null;

  // Custom problems count too. Waiting for them (or for their load to fail, which leaves
  // the built-in ones) keeps the review queue from claiming there is nothing to redo and
  // then changing its mind when they arrive.
  const { custom, loaded: customLoaded } = useCustomProblems();
  const reviewable = useMemo(() => [...problems, ...custom], [custom]);
  const stats = useMemo(
    () => (sessions && customLoaded ? computeProgressStats(sessions, problems, custom) : null),
    [sessions, customLoaded, custom],
  );

  return (
    <div className="min-h-full bg-zinc-950 text-zinc-100">
      <div className="mx-auto max-w-3xl px-6 py-10">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Your progress</h1>
            <p className="mt-1 text-sm text-zinc-400">
              Solved problems, streak, practice time and what to redo next, from your
              saved sessions.
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <Link to="/" className="text-sm text-blue-400 hover:underline">
              Back to problems
            </Link>
            <ThemeSwitcher />
          </div>
        </div>

        <div className="mt-8">
          {authLoading ? (
            <p className="text-sm text-zinc-500">Loading…</p>
          ) : !user ? (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 text-center">
              <p className="text-sm text-zinc-300">Sign in to see your progress.</p>
              <Link
                to="/auth"
                className="mt-3 inline-block rounded-lg bg-blue-500 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-400"
              >
                Sign in
              </Link>
            </div>
          ) : error ? (
            <p className="text-sm text-red-400">Could not load your progress: {error}</p>
          ) : !stats ? (
            <p className="text-sm text-zinc-500">Loading your sessions…</p>
          ) : stats.totalSessions === 0 ? (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 text-center">
              <p className="text-sm text-zinc-300">No saved sessions yet.</p>
              <p className="mt-1 text-xs text-zinc-500">
                Solve a problem and save it to start tracking your progress.
              </p>
              <Link
                to="/"
                className="mt-3 inline-block rounded-lg bg-blue-500 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-400"
              >
                Pick a problem
              </Link>
            </div>
          ) : (
            <div className="space-y-8">
              <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatCard
                  value={`${stats.solvedCount} / ${problems.length}`}
                  label="Problems solved"
                />
                <StatCard
                  value={`${stats.currentStreakDays}${stats.currentStreakDays === 1 ? ' day' : ' days'}`}
                  label="Current streak"
                />
                <StatCard value={formatDuration(stats.totalTimeMs)} label="Time practising" />
                <StatCard value={String(stats.totalSessions)} label="Sessions saved" />
              </section>

              {/*
                The one actionable section, so it sits directly under the headline numbers
                rather than below the breakdowns. `sessions` is non-null in this branch -
                `stats` is derived from it - but TypeScript cannot see that through the
                memo, and the fallback is unreachable rather than meaningful.
              */}
              <ReviewQueue sessions={sessions ?? []} catalog={reviewable} />

              <section className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
                <h2 className="mb-4 text-sm font-semibold text-zinc-300">By difficulty</h2>
                <div className="space-y-4">
                  {stats.byDifficulty.map((row) => (
                    <SolvedBar
                      key={row.difficulty}
                      label={row.difficulty}
                      solved={row.solved}
                      total={row.total}
                      color={difficultyBar[row.difficulty]}
                    />
                  ))}
                </div>
                {stats.own.total > 0 && (
                  <div className="mt-4 border-t border-zinc-800 pt-4">
                    <SolvedBar
                      label="Your own problems"
                      solved={stats.own.solved}
                      total={stats.own.total}
                      color="bg-blue-500"
                    />
                  </div>
                )}
              </section>

              {stats.byLanguage.length > 0 && (
                <section className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
                  <h2 className="mb-4 text-sm font-semibold text-zinc-300">Most frequent languages used across sessions</h2>
                  <ul className="flex flex-wrap gap-2">
                    {stats.byLanguage.map((l) => (
                      <li
                        key={l.language}
                        className="rounded-md bg-zinc-800 px-3 py-1 text-sm text-zinc-300"
                      >
                        {LANGUAGE_LABELS[l.language]}
                        <span className="ml-1.5 text-xs text-zinc-500">{l.count}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <p className="text-xs text-zinc-500">
                {stats.attemptedCount} of {problems.length} problems attempted.{' '}
                <Link to="/" className="text-blue-400 hover:underline">
                  Keep going &rarr;
                </Link>
              </p>
            </div>
          )}
        </div>

        <SiteFooter />
      </div>
    </div>
  );
}
