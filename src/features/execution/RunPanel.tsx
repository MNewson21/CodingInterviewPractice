import { useEditorStore } from '../../stores/useEditorStore';
import { useExecutionStore } from '../../stores/useExecutionStore';
import { runTests, type TestResult, type Verdict } from './testRunner';
import { PistonError } from './pistonClient';
import type { Problem } from '../../types/problem';

/** Turn a thrown error into a user-facing message, with hints for known infra failures. */
function describeRunError(err: unknown): string {
  if (err instanceof PistonError) {
    if (err.kind === 'unavailable') {
      return 'Code-execution service is unavailable. If you are running locally, check that the Piston container is up (docker start piston).';
    }
    if (err.kind === 'rate-limited') {
      return 'Too many runs in a short time - wait a few seconds and try again.';
    }
  }
  return err instanceof Error ? err.message : String(err);
}

/**
 * Detect the most common custom-problem mistake: the hidden harness calls a function
 * the solver hasn't defined (usually a name mismatch, e.g. harness calls `solve` but
 * the function is named differently). Returns a plain-language hint, or null.
 */
function harnessHint(stderr: string): string | null {
  // Python: NameError: name 'solve' is not defined  |  JS/TS: ReferenceError: solve is not defined
  const m = stderr.match(/name '([^']+)' is not defined/) ?? stderr.match(/(\w+) is not defined/);
  if (!m) return null;
  return `"${m[1]}" isn't defined. The hidden run harness calls your function by a fixed name - rename your function (or the harness) so they match.`;
}

const verdictStyle: Record<Verdict, string> = {
  pass: 'text-green-400',
  fail: 'text-red-400',
  error: 'text-yellow-400',
};

/**
 * Render a test's stdin as named arguments (e.g. `word1="sunday", word2="saturday"`)
 * using the problem's `params`. Falls back to the raw stdin when no params are given.
 */
function formatInput(input: string, params?: Problem['params']): string {
  if (!params || params.length === 0) return input.trim() || '(none)';
  const lines = input.replace(/\n+$/, '').split('\n');
  return params
    .map((p, i) => {
      const value = lines[i] ?? '';
      return `${p.name}=${p.quote ? `"${value}"` : value}`;
    })
    .join(', ');
}

export function RunPanel({
  problem,
  onResults,
}: {
  problem: Problem;
  /**
   * Called with the verdicts the moment a run finishes successfully (not on a run that
   * threw). The session page hangs auto-save off this, so the save is driven by the run
   * event rather than by an effect watching the results in the store.
   */
  onResults?: (results: TestResult[]) => void;
}) {
  const code = useEditorStore((s) => s.code);
  const language = useEditorStore((s) => s.language);
  const running = useExecutionStore((s) => s.running);
  const results = useExecutionStore((s) => s.results);
  const error = useExecutionStore((s) => s.error);
  const setRunning = useExecutionStore((s) => s.setRunning);
  const setResults = useExecutionStore((s) => s.setResults);
  const setError = useExecutionStore((s) => s.setError);

  async function handleRun() {
    if (!code.trim()) {
      setError('Write some code before running the tests.');
      return;
    }
    // A run takes seconds, long enough to open another problem or switch language. Both
    // reset the store, and verdicts on the old code must not show up against the new.
    const { runId } = useExecutionStore.getState();
    const stale = () => useExecutionStore.getState().runId !== runId;
    setRunning(true);
    setError(null);
    try {
      const res = await runTests({
        language,
        code,
        testCases: problem.testCases,
        harness: problem.harness,
        judge: problem.judge,
      });
      if (stale()) return;
      setResults(res);
      onResults?.(res);
    } catch (err) {
      if (!stale()) setError(describeRunError(err));
    } finally {
      if (!stale()) setRunning(false);
    }
  }

  const passed = results?.filter((r) => r.verdict === 'pass').length ?? 0;
  const total = results?.length ?? 0;
  const pct = total ? (passed / total) * 100 : 0;

  return (
    <div className="flex h-full flex-col border-t border-zinc-800 bg-zinc-950">
      <div className="flex items-center justify-between px-4 py-2">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleRun}
            disabled={running}
            className="rounded bg-emerald-600 px-3 py-1 text-sm font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {running ? 'Running…' : 'Run tests'}
          </button>
          {results && (
            <span className="text-sm text-zinc-400">
              {passed}/{total} passed
            </span>
          )}
        </div>
        <span className="text-xs text-zinc-600">via Piston</span>
      </div>

      {/* Closeness signal: share of test cases passing. */}
      {results && (
        <div className="h-1 w-full bg-zinc-800">
          <div
            className={`h-full transition-all ${pct === 100 ? 'bg-green-500' : 'bg-emerald-500'}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-2">
        {/* Say so up front: otherwise a correct answer in a different order looks broken. */}
        {problem.judge === 'unordered' && (
          <p className="mb-2 rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-400">
            Judged as a set - the top-level items may be returned in any order. The contents of
            each item must still be in the order the problem asks for.
          </p>
        )}
        {error && (
          <p className="rounded border border-red-900 bg-red-950/40 p-2 text-xs text-red-300">
            {error}
          </p>
        )}
        {!error && !results && (
          <p className="text-xs text-zinc-600">Run the tests to see results.</p>
        )}
        {results && (
          <ul className="space-y-2">
            {results.map((r, i) => (
              <li key={i} className="rounded border border-zinc-800 bg-zinc-900 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">{r.name}</span>
                  <span className={`text-xs font-semibold uppercase ${verdictStyle[r.verdict]}`}>
                    {r.verdict}
                  </span>
                </div>
                <div className="mt-2 space-y-1 overflow-x-auto font-mono text-xs">
                  <div>
                    <span className="text-zinc-500">input: </span>
                    <span className="whitespace-pre-wrap text-zinc-300">{formatInput(r.input, problem.params)}</span>
                  </div>
                  <div>
                    <span className="text-zinc-500">expected: </span>
                    <span className="whitespace-pre-wrap text-zinc-300">{r.expected || '(empty)'}</span>
                  </div>
                  <div>
                    <span className="text-zinc-500">actual: </span>
                    <span className="whitespace-pre-wrap text-zinc-300">{r.actual || '(empty)'}</span>
                  </div>
                  {r.stderr && (
                    <div>
                      <span className="text-zinc-500">stderr: </span>
                      <span className="whitespace-pre-wrap text-red-300">{r.stderr}</span>
                    </div>
                  )}
                  {r.stderr && harnessHint(r.stderr) && (
                    <div className="rounded border border-amber-900/60 bg-amber-950/30 px-2 py-1 text-amber-300">
                      Hint: {harnessHint(r.stderr)}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
