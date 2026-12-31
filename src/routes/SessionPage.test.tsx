/**
 * The session page is the one place that needs a problem whole - starter code, hidden
 * harness and test cases - and since the catalog split those arrive from a separate
 * fetch. That makes "not found" and "not here yet" two different states, which this
 * suite pins: a real problem must never flash Problem-not-found on its way in.
 *
 * It also pins auto-save, which is wired to RunPanel's onResults rather than to an
 * effect watching the execution store. That wiring has a trap worth a regression test:
 * the callback fires in the same tick the results were stored, so anything reading the
 * verdicts from a render closure sees the PREVIOUS run and saves `in_progress` for a
 * solved attempt.
 *
 * Monaco, auth and the network are stubbed; the catalog is the real one.
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { User } from '@supabase/supabase-js';

// Signed-in state is per-test, so the auth mock reads a mutable binding rather than
// returning a fixed user.
let authUser: User | null = null;

// The editor is a 50 kB WebAssembly-ish dependency with no bearing on problem loading.
vi.mock('../features/editor/CodeEditor', () => ({
  CodeEditor: () => <div data-testid="code-editor" />,
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: authUser, loading: false }) }));
vi.mock('../features/problems/userProblems.api', () => ({ listUserProblems: vi.fn() }));
// The judge itself is covered by RunPanel.test.tsx; here only the verdicts matter.
vi.mock('../features/execution/testRunner', () => ({ runTests: vi.fn() }));
// Keep the real size helpers and AuthRequiredError, stub only the two network writes.
vi.mock('../features/sessions/sessions.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../features/sessions/sessions.api')>()),
  saveSession: vi.fn(),
  updateSession: vi.fn(),
  getSession: vi.fn(),
}));

import { SessionPage } from './SessionPage';
import { listUserProblems } from '../features/problems/userProblems.api';
import { useProblemsStore } from '../stores/useProblemsStore';
import { useExecutionStore } from '../stores/useExecutionStore';
import { useSessionStore } from '../stores/useSessionStore';
import { useEditorStore } from '../stores/useEditorStore';
import { useTimerStore } from '../stores/useTimerStore';
import { useKeystrokeStore } from '../stores/useKeystrokeStore';
import { runTests } from '../features/execution/testRunner';
import type { TestResult } from '../features/execution/testRunner';
import { getSession, saveSession, updateSession } from '../features/sessions/sessions.api';
import type { SessionRecord } from '../types/session';

const mockList = vi.mocked(listUserProblems);
const mockRunTests = vi.mocked(runTests);
const mockSaveSession = vi.mocked(saveSession);
const mockUpdateSession = vi.mocked(updateSession);
const mockGetSession = vi.mocked(getSession);

function result(verdict: TestResult['verdict']): TestResult {
  return { name: 'case', verdict, input: '', expected: '', actual: '', stderr: '' };
}

/** Render the page signed in, wait for the problem, then run the tests. */
async function runWithVerdicts(...verdicts: TestResult['verdict'][]) {
  authUser = { id: 'user-1' } as User;
  mockRunTests.mockResolvedValue(verdicts.map(result));
  renderAt('two-sum');
  await clickRun();
}

/**
 * Click Run once the page is ready for it. The button is painted a moment before the
 * effect that seeds the starter code runs, and a click in that gap is correctly answered
 * with "Write some code before running the tests" - so finding the button is not enough,
 * and tests that stopped there failed now and then.
 */
async function clickRun() {
  const run = await screen.findByRole('button', { name: 'Run tests' });
  await waitFor(() => expect(useEditorStore.getState().code).not.toBe(''));
  fireEvent.click(run);
}

function renderAt(problemId: string, resumeId?: string) {
  const path = `/session/${problemId}${resumeId ? `?session=${resumeId}` : ''}`;
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/session/:problemId" element={<SessionPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/**
 * Leftovers from a workspace the user had open before following a resume link. The
 * stores are module singletons that survive the route change, so this is the real
 * starting state of a resume - not a contrived one.
 */
const STALE_CODE = '# code from the problem I was looking at a minute ago';
function seedPreviousWorkspace() {
  useEditorStore.setState({ code: STALE_CODE, language: 'python' });
  useTimerStore.setState({ elapsedMs: 987_000, running: false });
  useSessionStore.setState({ saving: false, currentSessionId: 'someone-elses-session' });
  useKeystrokeStore.setState({
    events: [{ t: 1, range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 }, text: 'x', rangeLength: 0 }],
    recording: true,
    startTime: 1,
    lastActivityAt: null,
  });
}

beforeEach(() => {
  // The page reads matchMedia to decide between the stacked and split layouts.
  window.matchMedia = vi.fn().mockReturnValue({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as unknown as typeof window.matchMedia;
  useProblemsStore.setState({ ownerId: undefined, custom: [], loaded: false, loading: false, error: null });
  // Zustand stores are module singletons, so verdicts and save state leak between tests.
  useExecutionStore.getState().reset();
  useSessionStore.setState({ saving: false, currentSessionId: null });
  useEditorStore.setState({ code: '', language: 'python' });
  useTimerStore.getState().reset();
  useKeystrokeStore.getState().reset();
  authUser = null;
  mockList.mockResolvedValue([]);
  mockSaveSession.mockResolvedValue({ id: 'session-1' } as SessionRecord);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SessionPage', () => {
  it('shows a built-in problem once its run payload has loaded', async () => {
    renderAt('two-sum');

    // Before the payload lands the page is waiting, not empty-handed.
    expect(screen.getByText('Loading…')).toBeTruthy();

    // The title appears twice - the page header and the problem panel.
    await waitFor(() =>
      expect(screen.getAllByRole('heading', { name: 'Two Sum' })).toHaveLength(2),
    );
    expect(screen.getByTestId('code-editor')).toBeTruthy();
    // The run panel is downstream of the test cases, so its presence means the join
    // reached the part of the page that needs the session-only half of the catalog.
    expect(screen.getByRole('button', { name: 'Run tests' })).toBeTruthy();
    expect(screen.queryByText('Problem not found.')).toBeNull();
  });

  it('reports a genuinely unknown problem as not found', async () => {
    renderAt('no-such-problem');

    await waitFor(() => expect(screen.getByText('Problem not found.')).toBeTruthy());
  });

  it('auto-saves an all-pass run as solved, using that run\'s verdicts', async () => {
    await runWithVerdicts('pass', 'pass');

    await waitFor(() => expect(mockSaveSession).toHaveBeenCalledTimes(1));
    // 'solved' is the assertion that matters: 'in_progress' here would mean the save
    // read the verdicts from a stale render instead of the run that just finished.
    expect(mockSaveSession.mock.calls[0][0]).toMatchObject({
      problemId: 'two-sum',
      status: 'solved',
    });
    expect(await screen.findByText('Solved! Progress saved automatically.')).toBeTruthy();
  });

  it('does not auto-save a run that still has a failing case', async () => {
    await runWithVerdicts('pass', 'fail');

    await waitFor(() => expect(screen.getByText('1/2 passed')).toBeTruthy());
    expect(mockSaveSession).not.toHaveBeenCalled();
  });

  it('does not auto-save for a guest', async () => {
    mockRunTests.mockResolvedValue([result('pass')]);
    renderAt('two-sum');
    await clickRun();

    await waitFor(() => expect(screen.getByText('1/1 passed')).toBeTruthy());
    expect(mockSaveSession).not.toHaveBeenCalled();
  });

  // The stores outlive the route, so a save has to check it is still on the page it was
  // started from before it writes its result into them.
  it('does not attach a slow save to the problem opened after it', async () => {
    let finishSave!: (s: SessionRecord) => void;
    mockSaveSession.mockReturnValueOnce(new Promise((r) => (finishSave = r)));
    await runWithVerdicts('pass');
    await waitFor(() => expect(mockSaveSession).toHaveBeenCalledTimes(1));

    cleanup();
    renderAt('valid-parentheses');
    await screen.findByRole('button', { name: 'Run tests' });
    await waitFor(() => expect(useEditorStore.getState().code).not.toBe(''));
    await act(async () => finishSave({ id: 'two-sum-row' } as SessionRecord));

    // With the id left behind, saving this problem would overwrite the Two Sum attempt.
    expect(useSessionStore.getState().currentSessionId).toBeNull();
  });

  it('ignores the results of a run that was still going when another problem opened', async () => {
    let finishRun!: (r: TestResult[]) => void;
    mockRunTests.mockReturnValueOnce(new Promise((r) => (finishRun = r)));
    authUser = { id: 'user-1' } as User;
    renderAt('two-sum');
    await clickRun();

    cleanup();
    renderAt('valid-parentheses');
    await screen.findByRole('button', { name: 'Run tests' });
    await waitFor(() => expect(useEditorStore.getState().code).not.toBe(''));
    await act(async () => finishRun([result('pass')]));

    // Otherwise the new problem shows "1/1 passed" and saves as solved, unattempted.
    expect(useExecutionStore.getState().results).toBeNull();
    expect(useExecutionStore.getState().running).toBe(false);
    expect(mockSaveSession).not.toHaveBeenCalled();
  });

  it('starts the recording and results again when the language changes', async () => {
    mockRunTests.mockResolvedValue([result('pass')]);
    renderAt('two-sum');
    await clickRun();
    await waitFor(() => expect(useExecutionStore.getState().results).toHaveLength(1));
    useKeystrokeStore.setState({
      events: [{ t: 1, range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 }, text: 'x', rangeLength: 0 }],
    });

    fireEvent.change(screen.getByRole('combobox', { name: 'Language' }), { target: { value: 'java' } });
    expect(useEditorStore.getState().language).toBe('java');
    // Kept verdicts would let the untouched Java starter be saved as solved.
    expect(useExecutionStore.getState().results).toBeNull();
    // Kept keystrokes would be replayed over a starter they were not typed into.
    expect(useKeystrokeStore.getState().events).toEqual([]);
    expect(useKeystrokeStore.getState().recording).toBe(true);
  });

  it('ignores Save until the resumed attempt has loaded', async () => {
    authUser = { id: 'user-1' } as User;
    seedPreviousWorkspace();
    mockGetSession.mockReturnValueOnce(new Promise(() => {}));
    renderAt('two-sum', 'sess-7');

    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await act(async () => {});
    expect(mockUpdateSession).not.toHaveBeenCalled();
    expect(mockSaveSession).not.toHaveBeenCalled();
  });

  /**
   * `?session=<id>` arrives from the review queue's unfinished rows and from session
   * history's Edit links, both of which link by id out of a list fetched earlier - so
   * the id can be dead by the time it is clicked. The failure paths matter more than
   * the happy one: the stores outlive the route, so a resume that gives up halfway
   * leaves the previous workspace on screen under this problem's title.
   */
  describe('resuming a saved session', () => {
    beforeEach(() => {
      authUser = { id: 'user-1' } as User;
    });

    it('seeds the workspace from the saved attempt', async () => {
      seedPreviousWorkspace();
      mockGetSession.mockResolvedValueOnce({
        id: 'sess-7',
        language: 'python',
        code: 'def twoSum(nums, target): pass',
        durationMs: 42_000,
        keystrokes: [],
      } as unknown as SessionRecord);

      renderAt('two-sum', 'sess-7');

      expect(await screen.findByText('Resumed - edit and Save to update.')).toBeTruthy();
      expect(useEditorStore.getState().code).toBe('def twoSum(nums, target): pass');
      expect(useTimerStore.getState().elapsedMs).toBe(42_000);
      // Save must update this row rather than insert a second one.
      expect(useSessionStore.getState().currentSessionId).toBe('sess-7');
    });

    it('starts a fresh attempt when the session has been deleted', async () => {
      seedPreviousWorkspace();
      mockGetSession.mockResolvedValueOnce(null);

      renderAt('two-sum', 'gone');

      expect(
        await screen.findByText('That session no longer exists - starting a fresh attempt instead.'),
      ).toBeTruthy();
      // The assertion that matters: a leftover id would make Save overwrite an
      // unrelated session with this problem's code.
      expect(useSessionStore.getState().currentSessionId).toBeNull();
      // Starter code, not the code from wherever the user just came from.
      const { code } = useEditorStore.getState();
      expect(code).not.toBe(STALE_CODE);
      expect(code.length).toBeGreaterThan(0);
      expect(useTimerStore.getState().elapsedMs).toBe(0);
      // Recording restarted from empty, so the attempt is still replayable and does not
      // open with another problem's keystrokes already in the log.
      expect(useKeystrokeStore.getState().recording).toBe(true);
      expect(useKeystrokeStore.getState().events).toEqual([]);
    });

    it('starts a fresh attempt when the lookup fails, and says why', async () => {
      seedPreviousWorkspace();
      mockGetSession.mockRejectedValueOnce(new Error('network down'));

      renderAt('two-sum', 'sess-7');

      expect(
        await screen.findByText(/could not load that session \(network down\)/i),
      ).toBeTruthy();
      expect(useSessionStore.getState().currentSessionId).toBeNull();
      expect(useEditorStore.getState().code).not.toBe(STALE_CODE);
      expect(useKeystrokeStore.getState().recording).toBe(true);
    });
  });
});
