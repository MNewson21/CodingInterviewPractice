/**
 * Whose problems the hook hands out as people sign in, out, and over each other in one
 * tab. The store survives all of that, so each case here is one where trusting it alone
 * showed the wrong list.
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { Problem } from '../../types/problem';

let auth: { user: { id: string } | null; loading: boolean };
vi.mock('../../lib/auth', () => ({ useAuth: () => auth }));
vi.mock('./userProblems.api', () => ({ listUserProblems: vi.fn() }));

import { useCustomProblems } from './useCustomProblems';
import { listUserProblems } from './userProblems.api';
import { useProblemsStore } from '../../stores/useProblemsStore';

const mockList = vi.mocked(listUserProblems);

const GUEST = { user: null, loading: false };
const ALICE = { user: { id: 'alice' }, loading: false };
const BOB = { user: { id: 'bob' }, loading: false };

function problem(id: string): Problem {
  return {
    id, title: id, difficulty: 'easy', tags: [], description: '', examples: [], constraints: [],
    starterCode: {}, testCases: [],
  };
}

/** Every list the hook ever returned, so a wrong frame is caught and not just a wrong end. */
let seen: string[][];
function render() {
  seen = [];
  return renderHook(() => {
    const r = useCustomProblems();
    seen.push(r.custom.map((p) => p.id));
    return r;
  });
}

beforeEach(() => {
  auth = GUEST;
  useProblemsStore.setState({ ownerId: undefined, custom: [], loaded: false, loading: false, error: null });
  mockList.mockReset();
});

afterEach(cleanup);

describe('useCustomProblems', () => {
  it('gives a guest an empty list without asking the server', async () => {
    const { result } = render();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.custom).toEqual([]);
    expect(mockList).not.toHaveBeenCalled();
  });

  it('waits for the session lookup before treating anyone as a guest', () => {
    auth = { user: null, loading: true };
    const { result } = render();
    expect(result.current.loaded).toBe(false);
    expect(useProblemsStore.getState().ownerId).toBeUndefined();
  });

  it('loads the problems of someone who browsed as a guest and then signed in', async () => {
    mockList.mockResolvedValue([problem('a1')]);
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.loaded).toBe(true));

    auth = ALICE;
    rerender();
    expect(result.current.loaded).toBe(false);
    await waitFor(() => expect(result.current.custom.map((p) => p.id)).toEqual(['a1']));
  });

  it("never shows one user's problems to the next, not even for a frame", async () => {
    auth = ALICE;
    mockList.mockResolvedValueOnce([problem('a1')]);
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.custom).toHaveLength(1));

    seen.length = 0;
    auth = BOB;
    mockList.mockResolvedValueOnce([problem('b1')]);
    rerender();
    await waitFor(() => expect(result.current.custom.map((p) => p.id)).toEqual(['b1']));
    expect(seen.flat()).not.toContain('a1');
  });

  it('ignores a response that arrives after the user has signed out', async () => {
    let respond!: (p: Problem[]) => void;
    mockList.mockReturnValueOnce(new Promise((r) => (respond = r)));
    auth = ALICE;
    const { result, rerender } = render();

    auth = GUEST;
    rerender();
    await act(async () => respond([problem('a1')]));
    expect(result.current).toEqual({ custom: [], loaded: true, error: null });
    expect(useProblemsStore.getState().custom).toEqual([]);
  });

  it('asks once however many components read it', async () => {
    auth = ALICE;
    mockList.mockResolvedValue([problem('a1')]);
    const first = render();
    const second = renderHook(() => useCustomProblems());
    await waitFor(() => expect(second.result.current.custom).toHaveLength(1));
    expect(first.result.current.custom).toHaveLength(1);
    expect(mockList).toHaveBeenCalledTimes(1);
  });

  it('reports a failed load, and tries again on the next page', async () => {
    auth = ALICE;
    mockList.mockRejectedValueOnce(new Error('offline'));
    const first = render();
    await waitFor(() => expect(first.result.current.error).toBe('offline'));
    expect(first.result.current.loaded).toBe(true);
    first.unmount();

    mockList.mockResolvedValueOnce([problem('a1')]);
    const second = render();
    await waitFor(() => expect(second.result.current.custom).toHaveLength(1));
    expect(second.result.current.error).toBeNull();
  });
});
