import { describe, it, expect } from 'vitest';
import { buildReviewQueue, reviewIntervalDays } from './reviewQueue';
import type { Problem } from '../../types/problem';
import type { SessionSummary } from '../../types/session';

// ---- fixtures -------------------------------------------------------------

/** A session summary with sensible defaults; override only what a test cares about. */
function session(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id: 'sess-1',
    problemId: 'easy-1',
    language: 'python',
    status: 'solved',
    durationMs: 60_000,
    createdAt: daysAgoIso(0),
    isPublic: false,
    keystrokeCount: 0,
    ...overrides,
  };
}

/** A catalog problem stub — only id/title/difficulty reach a queue item. */
function problem(id: string, difficulty: Problem['difficulty'] = 'easy'): Problem {
  return {
    id,
    title: id,
    difficulty,
    tags: [],
    description: '',
    examples: [],
    constraints: [],
    starterCode: {},
    testCases: [{ stdin: '', expectedStdout: '' }],
  };
}

/** ISO timestamp for local noon `n` days ago (noon dodges DST/timezone day-boundary flakiness). */
function daysAgoIso(n: number): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d.toISOString();
}

const CATALOG: Problem[] = [
  problem('easy-1', 'easy'),
  problem('easy-2', 'easy'),
  problem('med-1', 'medium'),
  problem('hard-1', 'hard'),
];

// ---- reviewIntervalDays ---------------------------------------------------

describe('reviewIntervalDays', () => {
  it('lengthens the gap with each solve, then plateaus', () => {
    expect(reviewIntervalDays(1)).toBe(3);
    expect(reviewIntervalDays(2)).toBe(7);
    expect(reviewIntervalDays(3)).toBe(21);
    expect(reviewIntervalDays(4)).toBe(60);
  });

  it('clamps past the end of the ladder instead of running off it', () => {
    expect(reviewIntervalDays(5)).toBe(60);
    expect(reviewIntervalDays(99)).toBe(60);
  });

  it('treats a non-positive count as the first interval', () => {
    // Nothing in the queue should ask for this - `unfinished` items carry no interval -
    // but a 0 must not read as `INTERVAL_DAYS[-1]`, i.e. undefined.
    expect(reviewIntervalDays(0)).toBe(3);
  });
});

// ---- buildReviewQueue -----------------------------------------------------

describe('buildReviewQueue', () => {
  it('returns nothing for no sessions', () => {
    expect(buildReviewQueue([], CATALOG)).toEqual([]);
  });

  it('queues an attempted-but-never-solved problem as unfinished', () => {
    const queue = buildReviewQueue(
      [session({ problemId: 'med-1', status: 'in_progress', createdAt: daysAgoIso(2) })],
      CATALOG,
    );
    expect(queue).toHaveLength(1);
    expect(queue[0].problem.id).toBe('med-1');
    expect(queue[0].reason).toBe('unfinished');
    expect(queue[0].daysSince).toBe(2);
    expect(queue[0].timesSolved).toBe(0);
    expect(queue[0].daysOverdue).toBe(0);
  });

  it('treats an abandoned session as an attempt, not a solve', () => {
    const queue = buildReviewQueue(
      [session({ problemId: 'hard-1', status: 'abandoned', createdAt: daysAgoIso(1) })],
      CATALOG,
    );
    expect(queue[0].reason).toBe('unfinished');
  });

  it('leaves a recently solved problem out of the queue', () => {
    // Solved once, 2 days ago: inside the 3-day interval.
    const queue = buildReviewQueue(
      [session({ problemId: 'easy-1', createdAt: daysAgoIso(2) })],
      CATALOG,
    );
    expect(queue).toEqual([]);
  });

  it('queues a solve that has aged past its interval', () => {
    const queue = buildReviewQueue(
      [session({ problemId: 'easy-1', createdAt: daysAgoIso(10) })],
      CATALOG,
    );
    expect(queue).toHaveLength(1);
    expect(queue[0].reason).toBe('due');
    expect(queue[0].daysSince).toBe(10);
    expect(queue[0].timesSolved).toBe(1);
    expect(queue[0].daysOverdue).toBe(7);
  });

  it('becomes due exactly on the interval boundary, not a day late', () => {
    const onTheDay = buildReviewQueue(
      [session({ problemId: 'easy-1', createdAt: daysAgoIso(3) })],
      CATALOG,
    );
    expect(onTheDay).toHaveLength(1);
    expect(onTheDay[0].daysOverdue).toBe(0);

    const dayBefore = buildReviewQueue(
      [session({ problemId: 'easy-1', createdAt: daysAgoIso(2) })],
      CATALOG,
    );
    expect(dayBefore).toEqual([]);
  });

  it('counts repeat solves and applies the longer interval they earn', () => {
    const sessions = [
      session({ id: 's1', problemId: 'easy-1', createdAt: daysAgoIso(30) }),
      session({ id: 's2', problemId: 'easy-1', createdAt: daysAgoIso(10) }),
    ];
    // Two solves earn a 7-day gap, and the LAST one starts the clock: 10 days since,
    // so 3 days overdue. Measuring from the first solve would wrongly say 23.
    const queue = buildReviewQueue(sessions, CATALOG);
    expect(queue).toHaveLength(1);
    expect(queue[0].timesSolved).toBe(2);
    expect(queue[0].daysSince).toBe(10);
    expect(queue[0].daysOverdue).toBe(3);
  });

  it('counts a problem as solved even when a later attempt was abandoned', () => {
    // Giving up on a re-attempt must not demote a solved problem back to unfinished.
    const queue = buildReviewQueue(
      [
        session({ id: 's1', problemId: 'easy-1', createdAt: daysAgoIso(10) }),
        session({ id: 's2', problemId: 'easy-1', status: 'abandoned', createdAt: daysAgoIso(1) }),
      ],
      CATALOG,
    );
    expect(queue).toHaveLength(1);
    expect(queue[0].reason).toBe('due');
    expect(queue[0].timesSolved).toBe(1);
    // Still measured from the solve, not from the later abandoned attempt.
    expect(queue[0].daysSince).toBe(10);
  });

  it('ranks unfinished problems above due ones', () => {
    const queue = buildReviewQueue(
      [
        session({ id: 's1', problemId: 'easy-1', createdAt: daysAgoIso(90) }),
        session({ id: 's2', problemId: 'med-1', status: 'in_progress', createdAt: daysAgoIso(1) }),
      ],
      CATALOG,
    );
    expect(queue.map((i) => i.problem.id)).toEqual(['med-1', 'easy-1']);
    expect(queue.map((i) => i.reason)).toEqual(['unfinished', 'due']);
  });

  it('puts the freshest attempt first among unfinished problems', () => {
    const queue = buildReviewQueue(
      [
        session({ id: 's1', problemId: 'easy-1', status: 'in_progress', createdAt: daysAgoIso(20) }),
        session({ id: 's2', problemId: 'med-1', status: 'in_progress', createdAt: daysAgoIso(1) }),
        session({ id: 's3', problemId: 'hard-1', status: 'in_progress', createdAt: daysAgoIso(5) }),
      ],
      CATALOG,
    );
    expect(queue.map((i) => i.problem.id)).toEqual(['med-1', 'hard-1', 'easy-1']);
  });

  it('puts the most overdue problem first among due ones', () => {
    const queue = buildReviewQueue(
      [
        session({ id: 's1', problemId: 'easy-1', createdAt: daysAgoIso(10) }), // 7 over
        session({ id: 's2', problemId: 'med-1', createdAt: daysAgoIso(40) }), // 37 over
        session({ id: 's3', problemId: 'hard-1', createdAt: daysAgoIso(5) }), // 2 over
      ],
      CATALOG,
    );
    expect(queue.map((i) => i.problem.id)).toEqual(['med-1', 'easy-1', 'hard-1']);
  });

  it('breaks ties on problem id so the order is stable', () => {
    const sessions = [
      session({ id: 's1', problemId: 'med-1', createdAt: daysAgoIso(10) }),
      session({ id: 's2', problemId: 'easy-1', createdAt: daysAgoIso(10) }),
      session({ id: 's3', problemId: 'easy-2', createdAt: daysAgoIso(10) }),
    ];
    const ids = buildReviewQueue(sessions, CATALOG).map((i) => i.problem.id);
    expect(ids).toEqual(['easy-1', 'easy-2', 'med-1']);
    // Same input in a different order must produce the same ranking.
    expect(buildReviewQueue([...sessions].reverse(), CATALOG).map((i) => i.problem.id)).toEqual(ids);
  });

  it('skips sessions whose problem is no longer in the catalog', () => {
    // A deleted custom problem has no title to render and no page to link to.
    const queue = buildReviewQueue(
      [
        session({ id: 's1', problemId: 'deleted-custom', status: 'in_progress', createdAt: daysAgoIso(1) }),
        session({ id: 's2', problemId: 'easy-1', status: 'in_progress', createdAt: daysAgoIso(2) }),
      ],
      CATALOG,
    );
    expect(queue.map((i) => i.problem.id)).toEqual(['easy-1']);
  });

  it('ignores a session whose timestamp will not parse', () => {
    // A NaN date would otherwise compare false against everything and rank arbitrarily.
    const queue = buildReviewQueue(
      [session({ problemId: 'easy-1', status: 'in_progress', createdAt: 'not-a-date' })],
      CATALOG,
    );
    expect(queue).toEqual([]);
  });

  it('accepts an injected `now` so a fixed history ranks deterministically', () => {
    const now = new Date('2026-06-15T12:00:00.000Z');
    const queue = buildReviewQueue(
      [
        session({ id: 's1', problemId: 'easy-1', createdAt: '2026-06-01T12:00:00.000Z' }),
        session({ id: 's2', problemId: 'med-1', status: 'in_progress', createdAt: '2026-06-14T12:00:00.000Z' }),
      ],
      CATALOG,
      now,
    );
    expect(queue.map((i) => [i.problem.id, i.reason, i.daysSince])).toEqual([
      ['med-1', 'unfinished', 1],
      ['easy-1', 'due', 14],
    ]);
  });

  it('reports a same-day attempt as zero days old rather than negative', () => {
    const queue = buildReviewQueue(
      [session({ problemId: 'easy-1', status: 'in_progress', createdAt: daysAgoIso(0) })],
      CATALOG,
    );
    expect(queue[0].daysSince).toBe(0);
  });

  describe('resumeSessionId', () => {
    it('points an unfinished problem at its most recent attempt', () => {
      // The row offers to pick the attempt back up, so it has to name the newest one -
      // the earlier try has less of the work in it.
      const queue = buildReviewQueue(
        [
          session({ id: 'newest', problemId: 'easy-1', status: 'in_progress', createdAt: daysAgoIso(2) }),
          session({ id: 'oldest', problemId: 'easy-1', status: 'in_progress', createdAt: daysAgoIso(9) }),
        ],
        CATALOG,
      );
      expect(queue).toHaveLength(1);
      expect(queue[0].resumeSessionId).toBe('newest');
    });

    it('resumes the latest attempt even when that attempt was abandoned', () => {
      // `abandoned` is still where the code got to; the alternative is reopening an
      // older, less complete try.
      const queue = buildReviewQueue(
        [
          session({ id: 'gave-up', problemId: 'easy-1', status: 'abandoned', createdAt: daysAgoIso(1) }),
          session({ id: 'earlier', problemId: 'easy-1', status: 'in_progress', createdAt: daysAgoIso(5) }),
        ],
        CATALOG,
      );
      expect(queue[0].reason).toBe('unfinished');
      expect(queue[0].resumeSessionId).toBe('gave-up');
    });

    it('gives a due problem no resume target, so redoing it starts from scratch', () => {
      // Reopening the solution you are being asked to recall would defeat the point.
      const queue = buildReviewQueue(
        [session({ id: 's1', problemId: 'easy-1', createdAt: daysAgoIso(10) })],
        CATALOG,
      );
      expect(queue[0].reason).toBe('due');
      expect(queue[0].resumeSessionId).toBeNull();
    });

    it('keeps the first of two attempts saved at the same moment', () => {
      // Summaries arrive newest-first, so on a tie the earlier list position is the
      // better guess at "latest".
      const sameMoment = daysAgoIso(3);
      const queue = buildReviewQueue(
        [
          session({ id: 'first-listed', problemId: 'easy-1', status: 'in_progress', createdAt: sameMoment }),
          session({ id: 'second-listed', problemId: 'easy-1', status: 'in_progress', createdAt: sameMoment }),
        ],
        CATALOG,
      );
      expect(queue[0].resumeSessionId).toBe('first-listed');
    });
  });
});
