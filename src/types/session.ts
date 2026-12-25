import type { Language } from './problem';

export interface KeystrokeEvent {
  /** Milliseconds since the session started. */
  t: number;
  range: {
    startLine: number;
    startCol: number;
    endLine: number;
    endCol: number;
  };
  /** Inserted text. Empty string represents a pure deletion. */
  text: string;
  /** Number of characters removed by this edit. */
  rangeLength: number;
}

export type SessionStatus = 'in_progress' | 'solved' | 'abandoned';

export interface SessionRecord {
  id: string;
  userId: string;
  problemId: string;
  language: Language;
  code: string | null;
  status: SessionStatus;
  durationMs: number | null;
  keystrokes: KeystrokeEvent[];
  aiReview: unknown | null;
  createdAt: string;
  /** When true, anyone with the /replay/:id link can view this session. */
  isPublic: boolean;
}

/**
 * Metadata-only view of a session, as returned by `listSessionSummaries`. Deliberately
 * omits `code`, `aiReview` and the `keystrokes` log so listing pages never download a
 * multi-megabyte replay blob; `keystrokeCount` carries the only fact those pages needed
 * from it (whether a replay exists). Fetch the full {@link SessionRecord} via
 * `getSession` when the events themselves are required.
 */
export interface SessionSummary {
  id: string;
  problemId: string;
  language: Language;
  status: SessionStatus;
  durationMs: number | null;
  createdAt: string;
  /** When true, anyone with the /replay/:id link can view this session. */
  isPublic: boolean;
  /** Number of recorded keystroke events; > 0 means the session is replayable. */
  keystrokeCount: number;
}

/**
 * The subset of a session readable by a link-holder who is not the owner. Mirrors what
 * get_shared_replay returns (migration 0007) - deliberately omits userId and aiReview.
 */
export interface SharedReplay {
  id: string;
  problemId: string;
  language: Language;
  code: string | null;
  status: SessionStatus;
  durationMs: number | null;
  keystrokes: KeystrokeEvent[];
  createdAt: string;
}
