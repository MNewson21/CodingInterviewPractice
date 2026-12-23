import { describe, expect, it } from 'vitest';
import { problemProgress, summarizeAttempts } from './attempts';
import { buildReviewQueue } from '../progress/reviewQueue';
import type { SessionSummary } from '../../types/session';
import type { ProblemMeta } from '../../types/problem';

function session(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id: 'sess-1',
    problemId: 'two-sum',
    language: 'python',
    status: 'in_progress',
    durationMs: 60_000,
    createdAt: '2026-01-10T12:00:00.000Z',
    isPublic: false,
    keystrokeCount: 0,
    ...overrides,
  };
}

// The fold's ranking rules are pinned through buildReviewQueue in reviewQueue.test.ts;
// this suite covers what problemProgress adds on top.
describe('problemProgress', () => {
  it('is empty when there are no sessions', () => {
    const { solvedIds, unfinished } = problemProgress([]);
    expect(solvedIds.size).toBe(0);
    expect(unfinished.size).toBe(0);
  });

  it('treats in-progress and abandoned attempts alike as unfinished', () => {
    const { solvedIds, unfinished } = problemProgress([
      session({ id: 'a', problemId: 'two-sum', status: 'in_progress' }),
      session({ id: 'b', problemId: 'lru-cache', status: 'abandoned' }),
    ]);
    expect(solvedIds.size).toBe(0);
    expect([...unfinished]).toEqual([['two-sum', 'a'], ['lru-cache', 'b']]);
  });

  it('resumes the newest attempt whatever order the sessions arrive in', () => {
    const older = session({ id: 'older', createdAt: '2026-01-01T12:00:00.000Z' });
    const newer = session({ id: 'newer', createdAt: '2026-01-09T12:00:00.000Z' });
    expect(problemProgress([older, newer]).unfinished.get('two-sum')).toBe('newer');
    expect(problemProgress([newer, older]).unfinished.get('two-sum')).toBe('newer');
  });

  it('keeps a solved problem solved when a later retry fails', () => {
    const { solvedIds, unfinished } = problemProgress([
      session({ id: 'retry', status: 'in_progress', createdAt: '2026-01-09T12:00:00.000Z' }),
      session({ id: 'solve', status: 'solved', createdAt: '2026-01-01T12:00:00.000Z' }),
    ]);
    expect([...solvedIds]).toEqual(['two-sum']);
    expect(unfinished.size).toBe(0);
  });

  it('counts a solve even when its timestamp is unreadable', () => {
    // The fold drops this row because it cannot rank it. If solved state came from the
    // fold too, the problem would lose its tick and be offered for resuming.
    const sessions = [
      session({ id: 'solve', status: 'solved', createdAt: 'not a date' }),
      session({ id: 'retry', status: 'in_progress' }),
    ];
    expect(summarizeAttempts(sessions).get('two-sum')?.lastSolvedAt).toBeNull();
    const { solvedIds, unfinished } = problemProgress(sessions);
    expect(solvedIds.has('two-sum')).toBe(true);
    expect(unfinished.has('two-sum')).toBe(false);
  });

  it('agrees with the review queue on what is unfinished and what to resume', () => {
    const catalog = ['two-sum', 'lru-cache', 'word-break'].map(
      (id): ProblemMeta => ({
        id, title: id, difficulty: 'easy', tags: [], description: '', examples: [], constraints: [],
      }),
    );
    const sessions = [
      session({ id: 'a', problemId: 'two-sum', createdAt: '2026-01-05T12:00:00.000Z' }),
      session({ id: 'b', problemId: 'two-sum', status: 'abandoned', createdAt: '2026-01-07T12:00:00.000Z' }),
      session({ id: 'c', problemId: 'lru-cache', status: 'solved' }),
      session({ id: 'd', problemId: 'word-break', status: 'abandoned' }),
    ];
    const queued = buildReviewQueue(sessions, catalog, new Date('2026-01-11T12:00:00.000Z'))
      .filter((i) => i.reason === 'unfinished')
      .map((i) => [i.problem.id, i.resumeSessionId]);
    expect(new Map(queued as [string, string][])).toEqual(problemProgress(sessions).unfinished);
  });
});
