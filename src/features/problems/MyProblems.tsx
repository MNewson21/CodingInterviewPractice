import type { Problem } from '../../types/problem';
import { useProblemsStore } from '../../stores/useProblemsStore';
import { useProblemProgress } from '../sessions/useProblemProgress';
import { downloadProblem } from './problemFile';
import { ProblemRow } from './ProblemRow';
import { useCustomProblems } from './useCustomProblems';
import { deleteUserProblem } from './userProblems.api';

/**
 * The user's own problems, marked solved or unfinished like the built-in catalog, with
 * controls to edit, export and delete each one.
 */
export function MyProblems({ onEdit }: { onEdit?: (p: Problem) => void }) {
  const { custom, loaded, error } = useCustomProblems();
  const { solvedIds, unfinished } = useProblemProgress();
  const removeCustom = useProblemsStore((s) => s.removeCustom);

  async function handleDelete(id: string) {
    if (!window.confirm('Delete this problem?')) return;
    try {
      await deleteUserProblem(id);
      removeCustom(id);
    } catch {
      // non-fatal; leave the row in place
    }
  }

  if (error) return <p className="text-xs text-red-400">Could not load your problems: {error}</p>;
  if (!loaded) return <p className="text-xs text-zinc-600">Loading your problems…</p>;
  if (custom.length === 0) {
    return <p className="text-xs text-zinc-600">No custom problems yet. Drop a .json above to add one.</p>;
  }

  return (
    <ul className="divide-y divide-zinc-800 rounded-lg border border-zinc-800">
      {custom.map((p) => (
        <ProblemRow
          key={p.id}
          problem={p}
          solved={solvedIds.has(p.id)}
          resumeSessionId={unfinished.get(p.id)}
          actions={
            <>
              {onEdit && (
                <button
                  type="button"
                  onClick={() => onEdit(p)}
                  className="text-xs text-emerald-400 hover:underline"
                >
                  Edit
                </button>
              )}
              <button
                type="button"
                onClick={() => downloadProblem(p)}
                className="text-xs text-blue-400 hover:underline"
              >
                Export
              </button>
              <button
                type="button"
                onClick={() => handleDelete(p.id)}
                className="text-xs text-zinc-500 hover:text-red-400"
              >
                Delete
              </button>
            </>
          }
        />
      ))}
    </ul>
  );
}
