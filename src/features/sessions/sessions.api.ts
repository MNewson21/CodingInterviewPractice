import { supabase } from '../../lib/supabaseClient';
import type { Language } from '../../types/problem';
import type {
  KeystrokeEvent,
  SessionRecord,
  SessionStatus,
  SessionSummary,
  SharedReplay,
} from '../../types/session';

// DB rows are snake_case; the app uses camelCase. Map at this boundary.
interface SessionRow {
  id: string;
  user_id: string;
  problem_id: string;
  language: string;
  code: string | null;
  status: SessionStatus;
  duration_ms: number | null;
  keystrokes: KeystrokeEvent[] | null;
  ai_review: unknown | null;
  created_at: string;
  is_public: boolean;
  /** Generated column (migration 0005): jsonb_array_length(keystrokes). */
  keystroke_count: number;
}

function fromRow(r: SessionRow): SessionRecord {
  return {
    id: r.id,
    userId: r.user_id,
    problemId: r.problem_id,
    language: r.language as Language,
    code: r.code,
    status: r.status,
    durationMs: r.duration_ms,
    keystrokes: r.keystrokes ?? [],
    aiReview: r.ai_review,
    createdAt: r.created_at,
    isPublic: r.is_public ?? false,
  };
}

export interface SaveSessionInput {
  problemId: string;
  language: Language;
  code: string;
  status: SessionStatus;
  durationMs: number;
  keystrokes?: KeystrokeEvent[];
}

/**
 * Above this serialized size we drop the keystroke log from a save so the row still
 * persists. Replay is the expendable part of a session; the code/progress is not.
 * Postgres handles large jsonb, but multi-MB payloads get slow and can hit request
 * limits - a long pair-programming-length session can accrue tens of thousands of events.
 */
export const MAX_KEYSTROKES_BYTES = 3_000_000; // ~3 MB

/** Rough byte size of the serialized keystroke log (UTF-16 length ≈ bytes for typical code). */
export function keystrokesByteSize(events: KeystrokeEvent[]): number {
  return JSON.stringify(events).length;
}

/** Thrown when a save/update is attempted without a valid session (signed out / token expired). */
export class AuthRequiredError extends Error {
  constructor(message = 'You must be signed in to save a session.') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

/** Resolve the current user id, or throw AuthRequiredError if the session is gone/expired. */
async function requireUserId(): Promise<string> {
  const { data: auth } = await supabase.auth.getUser();
  const userId = auth.user?.id;
  if (!userId) throw new AuthRequiredError();
  return userId;
}

/**
 * The signed-in user's id from the locally held session, or null. For reads only: it just
 * narrows a query whose results RLS decides anyway, so it is not worth the round trip
 * {@link requireUserId} makes to check the token before a write.
 */
async function localUserId(): Promise<string | null> {
  const { data: auth } = await supabase.auth.getSession();
  return auth.session?.user.id ?? null;
}

export async function saveSession(input: SaveSessionInput): Promise<SessionRecord> {
  const userId = await requireUserId();

  const { data, error } = await supabase
    .from('sessions')
    .insert({
      user_id: userId,
      problem_id: input.problemId,
      language: input.language,
      code: input.code,
      status: input.status,
      // duration_ms is an integer column; the timer accumulates fractional ms from
      // performance.now() deltas, so round before writing or Postgres rejects the float.
      duration_ms: Math.round(input.durationMs),
      keystrokes: input.keystrokes ?? [],
    })
    .select()
    .single();

  if (error) throw new Error(error.message);
  return fromRow(data as SessionRow);
}

/** Update an existing session in place (used when resuming/editing a saved attempt). */
export async function updateSession(
  id: string,
  input: SaveSessionInput,
): Promise<SessionRecord> {
  // Guard explicitly: without a session, RLS silently matches no rows and .single()
  // would throw a cryptic "no rows" error instead of a clear "please sign in".
  await requireUserId();

  const { data, error } = await supabase
    .from('sessions')
    .update({
      language: input.language,
      code: input.code,
      status: input.status,
      // duration_ms is an integer column; the timer accumulates fractional ms from
      // performance.now() deltas, so round before writing or Postgres rejects the float.
      duration_ms: Math.round(input.durationMs),
      keystrokes: input.keystrokes ?? [],
    })
    .eq('id', id)
    .select()
    .single();

  if (error) throw new Error(error.message);
  return fromRow(data as SessionRow);
}

/**
 * Explicit metadata columns for listing pages. `code`, `ai_review` and above all
 * `keystrokes` are omitted on purpose - see {@link listSessionSummaries}. Keep this list
 * in sync with {@link SessionSummary}; never add `keystrokes` to it.
 */
const SUMMARY_COLUMNS =
  'id, problem_id, language, status, duration_ms, created_at, is_public, keystroke_count';

type SummaryRow = Pick<
  SessionRow,
  'id' | 'problem_id' | 'language' | 'status' | 'duration_ms' | 'created_at' | 'is_public' | 'keystroke_count'
>;

export function summaryFromRow(r: SummaryRow): SessionSummary {
  return {
    id: r.id,
    problemId: r.problem_id,
    language: r.language as Language,
    status: r.status,
    durationMs: r.duration_ms,
    createdAt: r.created_at,
    isPublic: r.is_public ?? false,
    // Migration 0005 backfills every existing row, so this is not expected to be null
    // in practice - but a missing/ungranted column would arrive as undefined, and an
    // unknown count must degrade to "no replay" rather than link to an empty player.
    keystrokeCount: r.keystroke_count ?? 0,
  };
}

/**
 * The caller's sessions, newest first, as metadata only.
 *
 * This is the listing path used by the home page, tracks pages, progress page and
 * session history. It selects an explicit column list so the `keystrokes` jsonb log -
 * which {@link MAX_KEYSTROKES_BYTES} permits to reach ~3 MB per row - is never fetched
 * just to draw a solved badge or decide whether a Replay link belongs on a row. Use
 * {@link getSession} when the events themselves are needed.
 *
 * The owner filter states what this query means rather than leaning on RLS to imply it.
 * Policies are OR'd together, so any policy that widens what a user may read also widens
 * an unfiltered list: migration 0004 did exactly that, and other users' shared attempts
 * arrived here looking like the caller's own until 0008 removed it.
 */
async function fetchSessionSummaries(): Promise<SessionSummary[]> {
  const userId = await localUserId();
  if (!userId) throw new AuthRequiredError('You must be signed in to list your sessions.');

  const { data, error } = await supabase
    .from('sessions')
    .select(SUMMARY_COLUMNS)
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data as SummaryRow[]).map(summaryFromRow);
}

/**
 * The single query currently in flight, or null. See {@link listSessionSummaries}.
 */
let inFlightSummaries: Promise<SessionSummary[]> | null = null;

export function listSessionSummaries(): Promise<SessionSummary[]> {
  // The home page mounts two independent consumers in the same commit - ProblemList's
  // useProblemProgress and SessionHistory - so both effects fire in the same tick and
  // issue byte-identical queries. Sharing the pending promise collapses them into one
  // request.
  //
  // This deliberately coalesces rather than caches: the entry is cleared as soon as the
  // query settles, so navigating back after solving a problem still refetches and solved
  // badges cannot go stale. A cache here would need explicit invalidation on every save.
  inFlightSummaries ??= fetchSessionSummaries().finally(() => {
    inFlightSummaries = null;
  });

  // Each caller gets its own array so one consumer's list handling can never be observed
  // by the other - SessionHistory drops rows from its copy as the user deletes them.
  return inFlightSummaries.then((rows) => rows.slice());
}

/** Permanently delete one of the caller's saved sessions. RLS ensures only own rows match. */
export async function deleteSession(id: string): Promise<void> {
  // Guard explicitly so a signed-out caller gets a clear error rather than a silent
  // no-op (RLS would match zero rows and the delete would appear to "succeed").
  await requireUserId();

  const { error } = await supabase.from('sessions').delete().eq('id', id);

  if (error) throw new Error(error.message);
}

/**
 * One of the caller's own sessions in full, or null when there is no such session or it
 * is not theirs. A signed-out visitor owns nothing, so they get null without a request:
 * they have no access to the table, and asking would surface a raw "permission denied"
 * to someone who only followed a link that has since been unshared.
 */
export async function getSession(id: string): Promise<SessionRecord | null> {
  const userId = await localUserId();
  if (!userId) return null;

  const { data, error } = await supabase
    .from('sessions')
    .select()
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data ? fromRow(data as SessionRow) : null;
}

/**
 * Toggle whether a session is publicly shareable. Owner-only: RLS scopes the UPDATE to
 * the caller's rows, but we guard auth explicitly so a signed-out caller gets a clear
 * error instead of a silent zero-row no-op.
 */
export async function setSessionPublic(id: string, isPublic: boolean): Promise<void> {
  await requireUserId();

  const { error } = await supabase
    .from('sessions')
    .update({ is_public: isPublic })
    .eq('id', id);

  if (error) throw new Error(error.message);
}

/**
 * Fetch the public, read-only view of a shared session - readable by anyone with the
 * link (including signed-out visitors). Goes through the get_shared_replay function
 * (migration 0007) rather than the table, because a function can insist on being given an
 * id where an RLS policy cannot: shared sessions can be opened but not listed. It never
 * returns user_id or ai_review. Returns null when the id doesn't exist or isn't shared.
 */
export async function getSharedReplay(id: string): Promise<SharedReplay | null> {
  const { data, error } = await supabase
    .rpc('get_shared_replay', { p_session_id: id })
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return null;

  const r = data as Omit<SessionRow, 'user_id' | 'ai_review' | 'is_public' | 'keystroke_count'>;
  return {
    id: r.id,
    problemId: r.problem_id,
    language: r.language as Language,
    code: r.code,
    status: r.status,
    durationMs: r.duration_ms,
    keystrokes: r.keystrokes ?? [],
    createdAt: r.created_at,
  };
}
