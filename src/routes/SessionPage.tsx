import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useProblem } from '../features/problems/useProblem';
import { downloadProblem } from '../features/problems/problemFile';
import { ProblemPanel } from '../features/problems/ProblemPanel';
import { CodeEditor } from '../features/editor/CodeEditor';
import { LanguageSelect } from '../features/editor/LanguageSelect';
import { ThemeSwitcher } from '../features/editor/ThemeSwitcher';
import { Timer } from '../features/timer/Timer';
import { RunPanel } from '../features/execution/RunPanel';
import type { TestResult } from '../features/execution/testRunner';
import { ComplexityBadge } from '../features/analysis/ComplexityBadge';
import { AiPanel } from '../features/ai/AiPanel';
import {
  AuthRequiredError,
  getSession,
  keystrokesByteSize,
  MAX_KEYSTROKES_BYTES,
  saveSession,
  updateSession,
} from '../features/sessions/sessions.api';
import { clearDrafts, latestDraft, readDraft, writeDraft, type Draft } from '../features/sessions/drafts';
import {
  agoText,
  slotOf,
  syncDraft,
  untouchedCode,
  useDraftAutosave,
  type Workspace,
} from '../features/sessions/workspace';
import type { KeystrokeEvent } from '../types/session';
import { useAuth } from '../lib/auth';
import { starterFor } from '../lib/languages';
import type { Language } from '../types/problem';
import { useEditorStore } from '../stores/useEditorStore';
import { useTimerStore } from '../stores/useTimerStore';
import { useExecutionStore } from '../stores/useExecutionStore';
import { useSessionStore } from '../stores/useSessionStore';
import { useKeystrokeStore } from '../stores/useKeystrokeStore';
import { useAiStore } from '../stores/useAiStore';

export function SessionPage() {
  const { problemId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlSessionId = searchParams.get('session');
  // The URL follows the attempt on screen, so that a refresh comes back to it: its first
  // save gives it an id, for one. That is not a request to load something else, so the page
  // goes on treating the attempt as whatever it was opened as.
  const [relabelled, setRelabelled] = useState<{
    problemId: string;
    sessionId: string | null;
    openedAs: string | null;
  } | null>(null);
  const resumeId =
    relabelled && relabelled.problemId === problemId && relabelled.sessionId === urlSessionId
      ? relabelled.openedAs
      : urlSessionId;

  // Needs the whole problem, run payload included - the editor seeds from its starter
  // code and the run panel needs its test cases - so this waits on a fetch.
  const { problem, resolving } = useProblem(problemId);

  const { user, loading: authLoading } = useAuth();
  const language = useEditorStore((s) => s.language);
  const code = useEditorStore((s) => s.code);
  const setCode = useEditorStore((s) => s.setCode);
  const setLanguage = useEditorStore((s) => s.setLanguage);
  const elapsedMs = useTimerStore((s) => s.elapsedMs);
  const resetTimer = useTimerStore((s) => s.reset);
  const setElapsedMs = useTimerStore((s) => s.setElapsedMs);
  const resetExecution = useExecutionStore((s) => s.reset);
  const saving = useSessionStore((s) => s.saving);
  const setSaving = useSessionStore((s) => s.setSaving);
  const currentSessionId = useSessionStore((s) => s.currentSessionId);
  const setCurrentSessionId = useSessionStore((s) => s.setCurrentSessionId);
  const restoredFrom = useSessionStore((s) => s.restoredFrom);
  const setRestoredFrom = useSessionStore((s) => s.setRestoredFrom);
  const startRecording = useKeystrokeStore((s) => s.startRecording);
  const resumeRecording = useKeystrokeStore((s) => s.resumeRecording);
  const resetAi = useAiStore((s) => s.reset);

  // The save status line belongs to one workspace, so it is tagged with the problem and
  // resume target it was written for. Switching problems then clears it by derivation
  // rather than by the init effect below calling setSaveMsg(null), which would cost an
  // extra render on every switch.
  const workspaceKey = `${problem?.id ?? ''}:${resumeId ?? ''}`;
  const [saveMsgState, setSaveMsgState] = useState<{ key: string; text: string } | null>(null);
  const saveMsg = saveMsgState?.key === workspaceKey ? saveMsgState.text : null;
  const setSaveMsg = (text: string | null) =>
    setSaveMsgState(text === null ? null : { key: workspaceKey, text });

  // The workspace on screen, or null while one is still loading. The stores are module
  // singletons, so after an await the only way to tell that they still hold the attempt a
  // save was started for is to compare this with what it was at the start.
  const workspaceRef = useRef<Workspace | null>(null);
  useDraftAutosave(workspaceRef);
  // Bumped to open the same attempt again, once its draft has been discarded.
  const [reopened, setReopened] = useState(0);

  // Resizable split layout. Active on desktop only; mobile keeps the stacked layout.
  const splitRef = useRef<HTMLDivElement>(null);
  const rightPaneRef = useRef<HTMLDivElement>(null);
  const [leftWidth, setLeftWidth] = useState(40); // problem panel width, % of the split
  const [runHeight, setRunHeight] = useState(288); // test-cases panel height, px
  const [isDesktop, setIsDesktop] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches,
  );

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Drag the vertical divider to resize the problem panel vs. the editor.
  const startDragX = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const container = splitRef.current;
    if (!container) return;
    const onMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setLeftWidth(Math.min(70, Math.max(20, pct)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Drag the horizontal divider to resize the editor vs. the test-cases panel.
  const startDragY = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const pane = rightPaneRef.current;
    if (!pane) return;
    const onMove = (ev: PointerEvent) => {
      const rect = pane.getBoundingClientRect();
      const h = rect.bottom - ev.clientY;
      setRunHeight(Math.min(rect.height - 160, Math.max(120, h)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  function relabel(sessionId: string | null) {
    setRelabelled({ problemId: problemId!, sessionId, openedAs: resumeId });
    setSearchParams(sessionId ? { session: sessionId } : {}, { replace: true });
  }

  // Initialise the workspace whenever the resolved problem (or resume target) changes.
  // With ?session=<id> we reload that saved attempt to keep editing it; otherwise we
  // start a fresh recording from the starter code. Either way, unsaved work left behind
  // last time is picked up in preference. Waits for the session lookup, because whose
  // drafts to look for depends on it.
  useEffect(() => {
    if (!problem || authLoading) return;
    const owner = user?.id ?? null;
    const open = (saved: Workspace['saved']) => {
      workspaceRef.current = { owner, problem, saved };
    };

    // A clean attempt at this problem: starter code, a zeroed clock, and nothing carried
    // over from whichever workspace was open before. Every one of these matters, because
    // the stores are module singletons that outlive the route - see the resume-failure
    // path below, which is the case where leaving one of them alone does damage.
    const startFresh = () => {
      // Read the language from the store rather than this render's closure: the resume
      // path calls this from a settled promise, by which time a LanguageSelect switch
      // would have made the closure stale. Same reasoning as handleSave below.
      setCode(starterFor(problem, useEditorStore.getState().language));
      resetTimer();
      resetExecution();
      resetAi();
      setCurrentSessionId(null);
      setRestoredFrom(null);
      startRecording();
      open(null);
    };

    // Carry on from a draft, as edits to `saved` or as an attempt not saved yet.
    const restore = (draft: Draft, saved: Workspace['saved']) => {
      setLanguage(draft.language);
      setCode(draft.code);
      resetTimer();
      setElapsedMs(draft.elapsedMs);
      resetExecution();
      resetAi();
      setCurrentSessionId(saved?.id ?? null);
      setRestoredFrom(agoText(draft.savedAt));
      resumeRecording(draft.keystrokes);
      open(saved);
    };

    const unsavedSlot = { owner, problemId: problem.id, sessionId: null };
    const openUnsaved = (draft = latestDraft(unsavedSlot)) => {
      if (!draft) return startFresh();
      restore(draft, null);
      // Filed again under the current user. Work done as a guest belongs to whoever has
      // just signed in to save it, and must not be left for the next person here.
      clearDrafts(unsavedSlot, draft.language);
      writeDraft(unsavedSlot, { ...draft, base: null }, starterFor(problem, draft.language));
    };

    const close = () => {
      if (workspaceRef.current) syncDraft(workspaceRef.current);
      workspaceRef.current = null;
    };

    if (resumeId) {
      let cancelled = false;
      const slot = { owner, problemId: problem.id, sessionId: resumeId };
      const draft = latestDraft(slot);
      getSession(resumeId)
        .then((s) => {
          if (cancelled) return;
          if (draft && (!s || draft.base?.code !== (s.code ?? ''))) {
            // The saved attempt was deleted, or saved again from somewhere else, since
            // these edits were made. Writing them over it would undo that, and dropping
            // them would lose work, so they become an attempt of their own.
            openUnsaved(draft);
            clearDrafts(slot);
            relabel(null);
            setSaveMsg(
              s
                ? 'This attempt was updated elsewhere, so your unsaved changes were opened as a new one.'
                : 'That session no longer exists, so your unsaved changes were opened as a new attempt.',
            );
            return;
          }
          if (!s) {
            // Deleted since the link was built: both the progress page's review queue
            // and the home page's session history link by id out of a list fetched
            // earlier. Starting fresh matters far more than the message. Keeping the
            // previous workspace would show another problem's code under this title and
            // record no keystrokes - and currentSessionId would still point at the last
            // resumed session, so Save would overwrite THAT row with this problem's
            // code, quietly corrupting an unrelated saved attempt.
            openUnsaved();
            setSaveMsg('That session no longer exists - starting a fresh attempt instead.');
            return;
          }
          setSaveMsg('Resumed - edit and Save to update.');
          const saved = { id: s.id, language: s.language, code: s.code ?? '', keystrokes: s.keystrokes };
          if (draft) return restore(draft, saved);
          // Seed editor + timer from the saved attempt, then resume recording on top
          // of its keystrokes so the replay reconstructs old + new edits in order.
          setLanguage(s.language);
          setCode(s.code ?? '');
          resetTimer();
          setElapsedMs(s.durationMs ?? 0);
          resetExecution();
          resetAi();
          setCurrentSessionId(s.id);
          setRestoredFrom(null);
          resumeRecording(s.keystrokes);
          open(saved);
        })
        .catch((err) => {
          if (cancelled) return;
          const detail = err instanceof Error ? err.message : String(err);
          if (draft?.base) {
            // The draft holds everything needed to carry on without the server's copy.
            restore(draft, { id: resumeId, ...draft.base, keystrokes: [] });
            setSaveMsg(`Could not reach your saved session (${detail}) - showing your unsaved changes to it.`);
            return;
          }
          openUnsaved();
          setSaveMsg(`Could not load that session (${detail}) - starting a fresh attempt instead.`);
        });
      return () => {
        cancelled = true;
        close();
      };
    }

    openUnsaved();
    return close;
    // handleLanguageChange deals with language switches, so only depend on the problem id.
    // Not on `user` either: a sign-in that expires must not reload what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problem?.id, resumeId, authLoading, reopened]);

  function handleDiscardDraft() {
    if (!workspaceRef.current) return;
    if (!window.confirm('Discard these unsaved changes? This cannot be undone.')) return;
    clearDrafts(slotOf(workspaceRef.current));
    // Closed by hand, or closing would write the draft straight back.
    workspaceRef.current = null;
    setReopened((n) => n + 1);
  }

  // Switching language swaps in the code last written in that language, or its starter, so
  // everything measured against the old code goes with it. The keystrokes are offsets into
  // that code, and replaying them over a different starter garbles the replay; the verdicts
  // are what decides "solved" on save, and they are not about the code now on screen.
  function handleLanguageChange(next: Language) {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    // The old language's code is kept as a draft, so switching back returns to it.
    syncDraft(workspace);
    const draft = readDraft(slotOf(workspace), next);
    setLanguage(next);
    setCode(draft?.code ?? untouchedCode(workspace, next));
    resetExecution();
    if (draft) resumeRecording(draft.keystrokes);
    else if (workspace.saved?.language === next) resumeRecording(workspace.saved.keystrokes);
    else startRecording();
  }

  async function handleSave(auto = false) {
    const workspace = workspaceRef.current;
    // While a resumed attempt loads, the stores still hold the previous page's code and
    // session id, and saving would write one over the other.
    if (!problem || !workspace) return;
    if (!user) {
      setSaveMsg('Sign in to save your progress - your code will be here when you get back.');
      return;
    }
    setSaving(true);
    setSaveMsg(null);

    // Read from the store, not this render's closure: auto-save fires from the run
    // handler in the same tick the results were set, so the closure is one render stale.
    // Same reason the keystroke log below is read with getState().
    const results = useExecutionStore.getState().results;
    const allPassed =
      !!results && results.length > 0 && results.every((r) => r.verdict === 'pass');
    const base = {
      problemId: problem.id,
      language,
      code,
      status: (allPassed ? 'solved' : 'in_progress') as 'solved' | 'in_progress',
      durationMs: elapsedMs,
    };
    const events = useKeystrokeStore.getState().events;
    // Size guard: a very long session can produce a multi-MB keystroke log. Rather than
    // risk a slow or rejected save, drop the replay log when it's oversized so the row
    // (code + progress) still persists - replay is the expendable part.
    const oversized = keystrokesByteSize(events) > MAX_KEYSTROKES_BYTES;

    // Update the existing row when editing a saved attempt; insert otherwise.
    const persist = (keystrokes: KeystrokeEvent[]) => {
      const input = { ...base, keystrokes };
      return currentSessionId ? updateSession(currentSessionId, input) : saveSession(input);
    };

    // Once the server has it, the draft has done its job. Returns false if the page has
    // moved on to another workspace, whose state is then not this save's to touch.
    const settle = (id: string): boolean => {
      const slot = slotOf(workspace);
      if (workspaceRef.current !== workspace) {
        if (readDraft(slot, language)?.code === code) clearDrafts(slot);
        return false;
      }
      clearDrafts(slot);
      workspaceRef.current = { ...workspace, saved: { id, language, code, keystrokes: events } };
      // Anything typed while the save was in flight is a new draft, of the saved attempt.
      syncDraft(workspaceRef.current);
      setCurrentSessionId(id);
      setRestoredFrom(null);
      if (urlSessionId !== id) relabel(id);
      return true;
    };

    try {
      const saved = await persist(oversized ? [] : events);
      if (!settle(saved.id)) return;
      setSaveMsg(
        oversized
          ? 'Saved - this session is too long to store keystroke replay, so replay is unavailable for it. Your code is saved.'
          : auto
            ? 'Solved! Progress saved automatically.'
            : currentSessionId
              ? 'Updated'
              : 'Saved',
      );
    } catch (err) {
      // Token expired mid-session: useAuth flips `user` to null (swapping the button to
      // "Sign in to save"); show a clear message and keep the buffer so no work is lost.
      if (err instanceof AuthRequiredError) {
        setSaveMsg('Your sign-in expired - sign in again to save. Your code is kept.');
      } else if (!oversized && events.length > 0) {
        // Save-failure recovery: the keystroke payload may have been rejected (size/network).
        // Retry once without it so the user's code is never lost to a replay-log problem.
        try {
          const saved = await persist([]);
          if (!settle(saved.id)) return;
          setSaveMsg('Saved your code, but keystroke replay could not be saved this time.');
        } catch (err2) {
          setSaveMsg(err2 instanceof Error ? err2.message : String(err2));
        }
      } else {
        setSaveMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSaving(false);
    }
  }

  // Auto-save when a signed-in user passes every test, so "solved" is recorded without
  // them having to remember to click Save. Hung off the run finishing (see RunPanel's
  // onResults) rather than an effect watching the results: the run is the event, so this
  // fires exactly once per all-pass run with no guard against re-running on re-render.
  function handleRunResults(runResults: TestResult[]) {
    if (!user || saving) return;
    if (runResults.length === 0) return;
    if (!runResults.every((r) => r.verdict === 'pass')) return;
    void handleSave(true);
  }

  if (!problem || authLoading) {
    return (
      <div className="flex h-full items-center justify-center bg-zinc-950 text-zinc-100">
        {resolving || authLoading ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : (
          <div className="text-center">
            <p>Problem not found.</p>
            <Link to="/" className="mt-2 inline-block text-sm text-blue-400 hover:underline">
              Back to problems
            </Link>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-zinc-950 text-zinc-100">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-zinc-800 px-4 py-2">
        <Link to="/" className="shrink-0 text-sm text-zinc-400 hover:text-zinc-100 hover:underline">
          Problems
        </Link>
        <h1 className="truncate text-sm font-semibold">{problem.title}</h1>
        <div className="flex shrink-0 items-center gap-4">
          <ThemeSwitcher />
          <Timer />
          <LanguageSelect onChange={handleLanguageChange} />
          <button
            type="button"
            onClick={() => downloadProblem(problem)}
            className="rounded border border-zinc-700 bg-zinc-800 px-2 py-1 text-xs hover:bg-zinc-700"
            title="Download this problem as a shareable .json"
          >
            Export
          </button>
          {user ? (
            <button
              type="button"
              onClick={() => handleSave()}
              disabled={saving}
              className="rounded border border-zinc-700 bg-zinc-800 px-2 py-1 text-xs hover:bg-zinc-700 disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          ) : (
            <Link to="/auth" className="text-xs text-blue-400 hover:underline">
              Sign in to save
            </Link>
          )}
          {saveMsg && <span className="text-xs text-zinc-400">{saveMsg}</span>}
        </div>
      </header>

      {!user && (
        <div className="border-b border-zinc-800 bg-zinc-900/60 px-4 py-1.5 text-xs text-zinc-400">
          Guest mode - solve and run freely.{' '}
          <Link to="/auth" className="text-blue-400 hover:underline">
            Sign in
          </Link>{' '}
          to save your history.
        </div>
      )}

      {restoredFrom && (
        <div
          role="status"
          className="border-b border-zinc-800 bg-blue-500/10 px-4 py-1.5 text-xs text-zinc-300"
        >
          Picked up your unsaved work from {restoredFrom}.{' '}
          <button
            type="button"
            onClick={handleDiscardDraft}
            className="text-blue-400 hover:underline"
          >
            {currentSessionId ? 'Go back to the saved version' : 'Start over'}
          </button>
        </div>
      )}

      {/* Small screens get the stacked layout, but the editor is really a desktop
          experience - set expectations rather than pretend otherwise. */}
      <div className="border-b border-amber-900/40 bg-amber-950/30 px-4 py-1.5 text-xs text-amber-300/90 md:hidden">
        Best experienced on a desktop - the code editor has more room on a larger screen.
      </div>

      {/* Mobile: stack the panels and let the whole area scroll (the editor gets a
          fixed height so Monaco can render). md+: the classic side-by-side split with
          each pane managing its own scroll inside the viewport. */}
      <div ref={splitRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
        <section
          style={isDesktop ? { width: `${leftWidth}%` } : undefined}
          className="border-b border-zinc-800 md:min-w-[200px] md:shrink-0 md:overflow-y-auto md:border-b-0 md:border-r"
        >
          <ProblemPanel problem={problem} />
          <AiPanel problem={problem} />
        </section>

        {/* Drag to resize the problem panel vs. the editor (desktop only). */}
        <div
          onPointerDown={startDragX}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize problem panel"
          className="hidden w-1.5 shrink-0 cursor-col-resize bg-zinc-800 transition-colors hover:bg-blue-500/60 md:block"
        />

        <section ref={rightPaneRef} className="flex min-w-0 flex-col md:flex-1">
          <ComplexityBadge />
          <div className="h-[60vh] md:h-auto md:min-h-0 md:flex-1">
            <CodeEditor />
          </div>

          {/* Drag to resize the editor vs. the test-cases panel (desktop only). */}
          <div
            onPointerDown={startDragY}
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize test cases panel"
            className="hidden h-1.5 shrink-0 cursor-row-resize bg-zinc-800 transition-colors hover:bg-blue-500/60 md:block"
          />

          <div style={isDesktop ? { height: runHeight } : undefined} className="h-72 shrink-0">
            <RunPanel problem={problem} onResults={handleRunResults} />
          </div>
        </section>
      </div>
    </div>
  );
}
