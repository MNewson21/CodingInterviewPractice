import { ENABLED_LANGUAGES } from '../../lib/languages';
import type { Language } from '../../types/problem';
import type { KeystrokeEvent } from '../../types/session';

/**
 * Unsaved work, kept in this browser so a refresh, a closed tab or a trip to the sign-in
 * page does not throw it away. A draft lasts until the attempt is saved, the user discards
 * it, or {@link DRAFT_MAX_AGE_MS} passes. Nothing here is sent anywhere.
 *
 * Every function tolerates storage that is full, blocked or holding something unexpected:
 * drafts are a safety net, and a failing net must not take the editor down with it.
 */
export interface Draft {
  language: Language;
  code: string;
  /** Recorded so far. Replayed over the starter code, so it must always produce `code`. */
  keystrokes: KeystrokeEvent[];
  elapsedMs: number;
  /** When the code last changed, for telling the user how old the work is. */
  savedAt: number;
  /** When it was last on screen, which decides the language an attempt reopens in. */
  usedAt: number;
  /**
   * The saved version these edits were made to, or null for an attempt never saved. When
   * it no longer matches the saved session, that was updated somewhere else since.
   */
  base: { language: Language; code: string } | null;
}

/** Which attempt a draft belongs to. Each has at most one draft per language. */
export interface DraftSlot {
  /** User id, or null for a guest. */
  owner: string | null;
  problemId: string;
  /** The saved session being edited, or null for an attempt never saved. */
  sessionId: string | null;
}

export const DRAFT_MAX_AGE_MS = 30 * 86_400_000;

/**
 * Longest keystroke log kept with a draft, in characters. Browsers allow about 5 million
 * for the whole site, so one marathon attempt must not crowd out every other draft.
 */
const MAX_LOG_CHARS = 500_000;

const PREFIX = 'cip-draft:';
const GUEST = 'guest';

/**
 * Whose drafts someone may pick up: their own, and a guest's. A guest's are included so
 * that work done before signing in is still there after. Another user's never are.
 */
function readableOwners(owner: string | null): string[] {
  return owner ? [owner, GUEST] : [GUEST];
}

function keyFor(owner: string, slot: DraftSlot, language: Language): string {
  return `${PREFIX}${owner}:${slot.problemId}:${slot.sessionId ?? 'new'}:${language}`;
}

/** Run `fn` against localStorage, or return `fallback` when it is unavailable or throws. */
function withStorage<T>(fallback: T, fn: (storage: Storage) => T): T {
  try {
    return fn(window.localStorage);
  } catch {
    return fallback;
  }
}

function parse(raw: string | null): Draft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Draft;
    const valid =
      ENABLED_LANGUAGES.includes(d.language) &&
      typeof d.code === 'string' &&
      typeof d.elapsedMs === 'number' &&
      typeof d.savedAt === 'number' &&
      typeof d.usedAt === 'number' &&
      Array.isArray(d.keystrokes);
    return valid ? d : null;
  } catch {
    return null;
  }
}

/**
 * One edit that turns `from` into `to`, standing in for a log too long to store. The
 * replay then opens with the code as it was restored and carries on from there, where
 * simply dropping the log would leave later edits applied at the wrong positions.
 */
function asSingleEdit(from: string, to: string): KeystrokeEvent[] {
  const lines = from.split('\n');
  return [
    {
      t: 0,
      range: { startLine: 1, startCol: 1, endLine: lines.length, endCol: lines.at(-1)!.length + 1 },
      text: to,
      rangeLength: from.length,
    },
  ];
}

/** Store a draft. `starter` is the starter code its keystrokes are replayed over. */
export function writeDraft(slot: DraftSlot, draft: Draft, starter: string): void {
  const key = keyFor(slot.owner ?? GUEST, slot, draft.language);
  const compact = () =>
    JSON.stringify({ ...draft, keystrokes: asSingleEdit(starter, draft.code) } satisfies Draft);

  withStorage(undefined, (storage) => {
    const full = JSON.stringify(draft);
    try {
      storage.setItem(key, full.length - draft.code.length > MAX_LOG_CHARS ? compact() : full);
    } catch {
      // Most likely out of space. The code is what matters, so try once with just that.
      storage.setItem(key, compact());
    }
  });
}

/** The draft for one language of an attempt, or null. */
export function readDraft(slot: DraftSlot, language: Language): Draft | null {
  return withStorage(null, (storage) =>
    readableOwners(slot.owner)
      .map((owner) => parse(storage.getItem(keyFor(owner, slot, language))))
      .reduce(newest, null),
  );
}

/** The draft of an attempt that was last on screen, in whichever language, or null. */
export function latestDraft(slot: DraftSlot): Draft | null {
  removeExpiredDrafts();
  return ENABLED_LANGUAGES.map((l) => readDraft(slot, l)).reduce(newest, null);
}

function newest(a: Draft | null, b: Draft | null): Draft | null {
  if (!a || !b) return a ?? b;
  return b.usedAt > a.usedAt ? b : a;
}

/** Forget one language of an attempt, or all of them. Includes a guest's copy. */
export function clearDrafts(slot: DraftSlot, language?: Language): void {
  withStorage(undefined, (storage) => {
    for (const owner of readableOwners(slot.owner)) {
      for (const l of language ? [language] : ENABLED_LANGUAGES) {
        storage.removeItem(keyFor(owner, slot, l));
      }
    }
  });
}

/** Forget everything a user left in this browser, for when their account is deleted. */
export function clearDraftsOf(owner: string): void {
  removeWhere((key) => key.startsWith(`${PREFIX}${owner}:`));
}

function removeExpiredDrafts(now = Date.now()): void {
  removeWhere((key, storage) => {
    const draft = parse(storage.getItem(key));
    return !draft || now - draft.usedAt > DRAFT_MAX_AGE_MS;
  });
}

function removeWhere(match: (key: string, storage: Storage) => boolean): void {
  withStorage(undefined, (storage) => {
    const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)!);
    for (const key of keys) if (key.startsWith(PREFIX) && match(key, storage)) storage.removeItem(key);
  });
}
