import { useProblemProgress } from './useProblemProgress';

/**
 * The solved half of {@link useProblemProgress}, for callers that only count solves (the
 * track cards). Guests get an empty set.
 */
export function useSolvedIds(): Set<string> {
  return useProblemProgress().solvedIds;
}
