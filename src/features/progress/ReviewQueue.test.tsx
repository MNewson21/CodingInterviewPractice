/**
 * `reviewQueue.test.ts` pins the ranking; this suite covers what the section does with
 * it - that each reason renders the wording it earns, that the preview cap hides the
 * tail behind a toggle, and that the two states which look like "nothing to show"
 * (an empty queue vs no sessions at all) stay distinguishable. Rows are links into a
 * session, so the tree needs a router.
 *
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReviewQueue } from './ReviewQueue';
import type { Problem } from '../../types/problem';
import type { SessionSummary } from '../../types/session';

function session(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id: 'sess-1',
    problemId: 'two-sum',
    language: 'python',
    status: 'solved',
    durationMs: 60_000,
    createdAt: daysAgoIso(0),
    isPublic: false,
    keystrokeCount: 0,
    ...overrides,
  };
}

function problem(id: string, title: string, difficulty: Problem['difficulty'] = 'easy'): Problem {
  return {
    id,
    title,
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
  problem('two-sum', 'Two Sum'),
  problem('lru-cache', 'LRU Cache', 'hard'),
  problem('word-break', 'Word Break', 'medium'),
];

function renderQueue(sessions: SessionSummary[], catalog: Problem[] = CATALOG) {
  return render(
    <MemoryRouter>
      <ReviewQueue sessions={sessions} catalog={catalog} />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
});

describe('ReviewQueue', () => {
  it('renders nothing at all when the user has no sessions', () => {
    // Distinct from an empty queue: the Progress page shows its own first-run state, so
    // a second "nothing here" panel would just be noise.
    const { container } = renderQueue([]);
    expect(container.textContent).toBe('');
  });

  it('explains itself when there are sessions but nothing to redo', () => {
    renderQueue([session({ problemId: 'two-sum', createdAt: daysAgoIso(1) })]);
    expect(screen.getByText(/nothing to redo right now/i)).toBeTruthy();
    expect(screen.queryByText('Two Sum')).toBeNull();
  });

  it('labels an unfinished attempt and links into its session', () => {
    renderQueue([
      session({ problemId: 'lru-cache', status: 'in_progress', createdAt: daysAgoIso(3) }),
    ]);
    expect(screen.getByText('Unfinished')).toBeTruthy();
    expect(screen.getByText(/attempted 3 days ago, not solved yet/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: /LRU Cache/ }).getAttribute('href')).toBe(
      '/session/lru-cache',
    );
  });

  it('labels a due solve with its repeat count and how overdue it is', () => {
    renderQueue([
      session({ id: 's1', problemId: 'word-break', createdAt: daysAgoIso(30) }),
      session({ id: 's2', problemId: 'word-break', createdAt: daysAgoIso(10) }),
    ]);
    expect(screen.getByText('Due')).toBeTruthy();
    expect(screen.getByText(/solved 2 times, last 10 days ago - 3 days overdue/i)).toBeTruthy();
  });

  it('says "due now" rather than "0 days overdue" on the boundary day', () => {
    renderQueue([session({ problemId: 'two-sum', createdAt: daysAgoIso(3) })]);
    expect(screen.getByText(/solved once, last 3 days ago - due now/i)).toBeTruthy();
  });

  it('words a same-day attempt as today', () => {
    renderQueue([
      session({ problemId: 'two-sum', status: 'in_progress', createdAt: daysAgoIso(0) }),
    ]);
    expect(screen.getByText(/attempted today, not solved yet/i)).toBeTruthy();
  });

  it('caps the list at six rows and reveals the rest on demand', () => {
    const catalog = Array.from({ length: 8 }, (_, i) => problem(`p-${i}`, `Problem ${i}`));
    const sessions = catalog.map((p, i) =>
      session({ id: `s-${i}`, problemId: p.id, status: 'in_progress', createdAt: daysAgoIso(i) }),
    );
    renderQueue(sessions, catalog);

    expect(screen.getAllByRole('link')).toHaveLength(6);
    expect(screen.queryByText('Problem 7')).toBeNull();
    expect(screen.getByText('8 problems')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Show all 8' }));
    expect(screen.getAllByRole('link')).toHaveLength(8);
    expect(screen.getByText('Problem 7')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.getAllByRole('link')).toHaveLength(6);
  });

  it('offers no toggle when everything already fits', () => {
    renderQueue([
      session({ problemId: 'two-sum', status: 'in_progress', createdAt: daysAgoIso(1) }),
    ]);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('1 problem')).toBeTruthy();
  });
});
