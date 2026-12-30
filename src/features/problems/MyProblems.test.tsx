/**
 * The user's own problems carry the same markers as the catalog, and gained a row that is
 * clickable all over - so the controls on it have to keep working rather than navigate.
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { Problem } from '../../types/problem';
import type { SessionSummary } from '../../types/session';

const user = { id: 'user-1' };
vi.mock('../../lib/auth', () => ({ useAuth: () => ({ user, loading: false }) }));
vi.mock('../sessions/sessions.api', () => ({ listSessionSummaries: vi.fn() }));
vi.mock('./userProblems.api', () => ({ listUserProblems: vi.fn(), deleteUserProblem: vi.fn() }));

import { MyProblems } from './MyProblems';
import { listSessionSummaries } from '../sessions/sessions.api';
import { deleteUserProblem, listUserProblems } from './userProblems.api';
import { useProblemsStore } from '../../stores/useProblemsStore';

function problem(id: string, title: string): Problem {
  return {
    id, title, difficulty: 'easy', tags: [], description: '', examples: [], constraints: [],
    starterCode: {}, testCases: [],
  };
}

function session(id: string, problemId: string, status: SessionSummary['status']): SessionSummary {
  return {
    id, problemId, status, language: 'python', durationMs: 60_000,
    createdAt: '2026-01-10T12:00:00.000Z', isPublic: false, keystrokeCount: 0,
  };
}

function Path() {
  return <output>{useLocation().pathname}</output>;
}

function renderList(onEdit = vi.fn()) {
  render(
    <MemoryRouter>
      <MyProblems onEdit={onEdit} />
      <Path />
    </MemoryRouter>,
  );
  return onEdit;
}

const row = async (title: string) => within((await screen.findByText(title)).closest('li')!);

beforeEach(() => {
  useProblemsStore.setState({ ownerId: undefined, custom: [], loaded: false, loading: false, error: null });
  vi.mocked(listUserProblems).mockResolvedValue([
    problem('p-open', 'Half Done'), problem('p-solved', 'Finished'), problem('p-new', 'Untouched'),
  ]);
  vi.mocked(listSessionSummaries).mockResolvedValue([
    session('s-open', 'p-open', 'in_progress'), session('s-solved', 'p-solved', 'solved'),
  ]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('MyProblems', () => {
  it('marks solved and unfinished problems, and resumes only the unfinished one', async () => {
    renderList();
    expect(await (await row('Half Done')).findByRole('img', { name: 'Unfinished' })).toBeTruthy();
    expect((await row('Finished')).getByRole('img', { name: 'Solved' })).toBeTruthy();
    expect((await row('Untouched')).queryByRole('img')).toBeNull();

    const resume = screen.getAllByRole('link', { name: /^Resume/ });
    expect(resume.map((a) => a.getAttribute('href'))).toEqual(['/session/p-open?session=s-open']);
  });

  it('edits without opening the problem', async () => {
    const onEdit = renderList();
    fireEvent.click((await row('Finished')).getByRole('button', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'p-solved' }));
    expect(screen.getByRole('status').textContent).toBe('/');
  });

  it('deletes a problem once confirmed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.mocked(deleteUserProblem).mockResolvedValue();
    renderList();
    fireEvent.click((await row('Untouched')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Untouched')).toBeNull());
    expect(deleteUserProblem).toHaveBeenCalledWith('p-new');
    expect(screen.getByRole('status').textContent).toBe('/');
  });
});
