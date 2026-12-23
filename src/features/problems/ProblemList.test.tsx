/**
 * What the problem list does with saved sessions: marks solved and unfinished problems,
 * offers to resume only the unfinished ones, and filters on both. The rules for deciding
 * which is which live in attempts.test.ts; only auth and the network are stubbed here, so
 * the hook and the derivation behind the markers are the real ones.
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { User } from '@supabase/supabase-js';
import type { ProblemMeta } from '../../types/problem';
import type { SessionSummary } from '../../types/session';

let authUser: User | null = null;
vi.mock('../../lib/auth', () => ({ useAuth: () => ({ user: authUser, loading: false }) }));
vi.mock('../sessions/sessions.api', () => ({ listSessionSummaries: vi.fn() }));

import { ProblemList } from './ProblemList';
import { listSessionSummaries } from '../sessions/sessions.api';

const mockList = vi.mocked(listSessionSummaries);

function problem(id: string, title: string): ProblemMeta {
  return { id, title, difficulty: 'easy', tags: ['array'], description: '', examples: [], constraints: [] };
}

function session(overrides: Partial<SessionSummary>): SessionSummary {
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

const CATALOG = [
  problem('two-sum', 'Two Sum'),
  problem('lru-cache', 'LRU Cache'),
  problem('word-break', 'Word Break'),
];

// One solved, one unfinished, one never opened.
const SESSIONS = [
  session({ id: 's-solved', problemId: 'two-sum', status: 'solved' }),
  session({ id: 's-open', problemId: 'lru-cache', status: 'in_progress' }),
];

function renderList() {
  return render(
    <MemoryRouter>
      <ProblemList problems={CATALOG} />
    </MemoryRouter>,
  );
}

/** The list row holding a problem title. */
function row(title: string): HTMLElement {
  return screen.getByText(title).closest('li')!;
}

function titles(): (string | undefined)[] {
  return CATALOG.map((p) => p.title).filter((t) => screen.queryByText(t));
}

beforeEach(() => {
  authUser = { id: 'user-1' } as User;
  mockList.mockResolvedValue(SESSIONS);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ProblemList status', () => {
  it('tells solved, unfinished and untouched problems apart', async () => {
    renderList();
    await waitFor(() => expect(within(row('Two Sum')).getByRole('img', { name: 'Solved' })).toBeTruthy());
    expect(within(row('LRU Cache')).getByRole('img', { name: 'Unfinished' })).toBeTruthy();
    expect(within(row('Word Break')).queryByRole('img')).toBeNull();
    expect(screen.getByText('Showing 3 of 3 · 1 solved · 1 unfinished')).toBeTruthy();
  });

  it('offers Resume on the unfinished problem only, pointing at the saved attempt', async () => {
    renderList();
    const resume = await screen.findByRole('link', { name: /^Resume/ });
    expect(resume.getAttribute('href')).toBe('/session/lru-cache?session=s-open');
    expect(screen.getAllByRole('link', { name: /^Resume/ })).toHaveLength(1);
  });

  it('still opens a clean attempt from the row itself', async () => {
    renderList();
    await screen.findByRole('link', { name: /^Resume/ });
    expect(screen.getByRole('link', { name: 'LRU Cache' }).getAttribute('href')).toBe(
      '/session/lru-cache',
    );
  });

  it('filters to unfinished, while unsolved keeps never-opened problems too', async () => {
    renderList();
    await screen.findByRole('link', { name: /^Resume/ });

    fireEvent.click(screen.getByRole('button', { name: 'unfinished' }));
    expect(titles()).toEqual(['LRU Cache']);

    fireEvent.click(screen.getByRole('button', { name: 'unsolved' }));
    expect(titles()).toEqual(['LRU Cache', 'Word Break']);

    fireEvent.click(screen.getByRole('button', { name: 'solved' }));
    expect(titles()).toEqual(['Two Sum']);
  });

  it('shows guests a plain list and asks the server for nothing', () => {
    authUser = null;
    renderList();
    expect(titles()).toHaveLength(3);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByRole('button', { name: 'unfinished' })).toBeNull();
    expect(mockList).not.toHaveBeenCalled();
  });

  it('renders the list without markers when the sessions cannot be loaded', async () => {
    mockList.mockRejectedValue(new Error('offline'));
    renderList();
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    expect(titles()).toHaveLength(3);
    expect(screen.queryByRole('img')).toBeNull();
  });
});
