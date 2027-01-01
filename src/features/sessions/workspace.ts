import { useEffect, type RefObject } from 'react';
import { starterFor } from '../../lib/languages';
import { useEditorStore } from '../../stores/useEditorStore';
import { useKeystrokeStore } from '../../stores/useKeystrokeStore';
import { useTimerStore } from '../../stores/useTimerStore';
import type { Language, Problem } from '../../types/problem';
import type { KeystrokeEvent } from '../../types/session';
import { clearDrafts, readDraft, writeDraft, type DraftSlot } from './drafts';

/**
 * The attempt open on the session page. The code itself lives in the editor store; this is
 * what the store cannot say: whose attempt it is, and what it would revert to.
 */
export interface Workspace {
  /**
   * Fixed when the attempt was opened. If the sign-in expires halfway, later edits are
   * still that user's, and must not be filed as a guest's for the next person to find.
   */
  owner: string | null;
  problem: Problem;
  /** The saved session this edits, as last saved, or null for an attempt never saved. */
  saved: { id: string; language: Language; code: string; keystrokes: KeystrokeEvent[] } | null;
}

export function slotOf(w: Workspace): DraftSlot {
  return { owner: w.owner, problemId: w.problem.id, sessionId: w.saved?.id ?? null };
}

/** What the editor holds in `language` before the user has changed anything. */
export function untouchedCode(w: Workspace, language: Language): string {
  return w.saved?.language === language ? w.saved.code : starterFor(w.problem, language);
}

/** Bring the stored draft into line with the editor: written if edited, removed if not. */
export function syncDraft(w: Workspace): void {
  const { language, code } = useEditorStore.getState();
  if (code === untouchedCode(w, language)) {
    clearDrafts(slotOf(w), language);
    return;
  }
  const stored = readDraft(slotOf(w), language);
  writeDraft(
    slotOf(w),
    {
      language,
      code,
      keystrokes: useKeystrokeStore.getState().events,
      elapsedMs: useTimerStore.getState().elapsedMs,
      // Looking at a draft without touching it does not make the work any newer.
      savedAt: stored?.code === code ? stored.savedAt : Date.now(),
      usedAt: Date.now(),
      base: w.saved && { language: w.saved.language, code: w.saved.code },
    },
    starterFor(w.problem, language),
  );
}

/** How long typing has to pause before it is written down. */
const PAUSE_MS = 800;

/**
 * Keeps the draft of the open workspace up to date: shortly after typing pauses, and at
 * once when the page is hidden, which is the last thing a phone reliably reports before
 * discarding a tab. Leaving for another page is the owner of `workspaceRef`'s to handle,
 * as it has to happen before the ref is cleared.
 */
export function useDraftAutosave(workspaceRef: RefObject<Workspace | null>): void {
  useEffect(() => {
    let timer: number | undefined;
    const sync = () => {
      window.clearTimeout(timer);
      timer = undefined;
      if (workspaceRef.current) syncDraft(workspaceRef.current);
    };
    const syncIfPending = () => {
      if (timer !== undefined) sync();
    };
    const unsubscribe = useEditorStore.subscribe((now, before) => {
      if (now.code === before.code && now.language === before.language) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(sync, PAUSE_MS);
    });
    window.addEventListener('pagehide', syncIfPending);
    document.addEventListener('visibilitychange', syncIfPending);
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
      window.removeEventListener('pagehide', syncIfPending);
      document.removeEventListener('visibilitychange', syncIfPending);
    };
  }, [workspaceRef]);
}

/** "just now" / "5 minutes ago" / "yesterday", for telling the user how old a draft is. */
export function agoText(then: number, now = Date.now()): string {
  const format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return format.format(-minutes, 'minute');
  if (minutes < 24 * 60) return format.format(-Math.floor(minutes / 60), 'hour');
  return format.format(-Math.floor(minutes / (24 * 60)), 'day');
}
