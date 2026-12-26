import { describe, it, expect, vi, beforeEach } from 'vitest';

// `lib/supabaseClient` calls createClient() at module load, which throws under Node 20
// (no WebSocket global). Mock it before importing anything that reaches it.
const order = vi.fn<(column: string, opts: { ascending: boolean }) => unknown>();
const maybeSingle = vi.fn<() => Promise<{ data: unknown; error: { message: string } | null }>>();
interface Filtered { order: typeof order; maybeSingle: typeof maybeSingle; eq: typeof eq }
const eq = vi.fn((_column: string, _value: string): Filtered => ({ order, maybeSingle, eq }));
const select = vi.fn((_columns?: string) => ({ eq }));
const from = vi.fn((_table: string) => ({ select }));
const rpc = vi.fn((_fn: string, _args: Record<string, unknown>) => ({ maybeSingle }));
const getAuthSession = vi.fn<() => Promise<{ data: { session: { user: { id: string } } | null } }>>();

vi.mock('../../lib/supabaseClient', () => ({
  isSupabaseConfigured: false,
  supabase: { from, rpc, auth: { getSession: getAuthSession } },
}));

const { AuthRequiredError, getSession, getSharedReplay, listSessionSummaries, summaryFromRow } =
  await import('./sessions.api');

/** A metadata row as PostgREST returns it for the summary column list. */
function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sess-1',
    problem_id: 'two-sum',
    language: 'python',
    status: 'solved',
    duration_ms: 60_000,
    created_at: '2026-01-02T03:04:05.000Z',
    is_public: false,
    keystroke_count: 12,
    ...overrides,
  };
}

beforeEach(() => {
  from.mockClear();
  select.mockClear();
  eq.mockClear();
  order.mockClear();
  rpc.mockClear();
  maybeSingle.mockResolvedValue({ data: null, error: null });
  getAuthSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } } });
  order.mockResolvedValue({ data: [row()], error: null });
});

describe('listSessionSummaries', () => {
  it('selects an explicit column list, never the whole row', async () => {
    await listSessionSummaries();
    expect(select).toHaveBeenCalledTimes(1);
    expect(typeof select.mock.calls[0]![0]).toBe('string');
  });

  // The entire point of this function: `keystrokes` is a jsonb log allowed to reach
  // ~3 MB per row, and listing pages were downloading it to draw badges and links.
  it('never requests the keystrokes column', async () => {
    await listSessionSummaries();
    expect(select.mock.calls[0]![0]).not.toContain('keystrokes');
  });

  it('does not request code or ai_review either', async () => {
    await listSessionSummaries();
    const columns = select.mock.calls[0]![0]!;
    expect(columns).not.toContain('code');
    expect(columns).not.toContain('ai_review');
  });

  // Not left to RLS: policies are OR'd, so while migration 0004's sharing policy existed an
  // unfiltered list mixed in every session anyone had shared.
  it("asks only for the caller's own sessions", async () => {
    await listSessionSummaries();
    expect(eq).toHaveBeenCalledWith('user_id', 'user-1');
  });

  it('rejects without querying when nobody is signed in', async () => {
    getAuthSession.mockResolvedValue({ data: { session: null } });
    await expect(listSessionSummaries()).rejects.toBeInstanceOf(AuthRequiredError);
    expect(from).not.toHaveBeenCalled();
  });

  it('requests every column the SessionSummary shape needs', async () => {
    await listSessionSummaries();
    const columns = select.mock.calls[0]![0]!.split(',').map((c) => c.trim());
    expect(columns.sort()).toEqual(
      [
        'created_at',
        'duration_ms',
        'id',
        'is_public',
        'keystroke_count',
        'language',
        'problem_id',
        'status',
      ].sort(),
    );
  });

  it('reads from the sessions table, newest first', async () => {
    await listSessionSummaries();
    expect(from).toHaveBeenCalledWith('sessions');
    expect(order).toHaveBeenCalledWith('created_at', { ascending: false });
  });

  it('maps snake_case rows to the camelCase summary shape', async () => {
    const [summary] = await listSessionSummaries();
    expect(summary).toEqual({
      id: 'sess-1',
      problemId: 'two-sum',
      language: 'python',
      status: 'solved',
      durationMs: 60_000,
      createdAt: '2026-01-02T03:04:05.000Z',
      isPublic: false,
      keystrokeCount: 12,
    });
  });

  it('throws the PostgREST error message when the query fails', async () => {
    order.mockResolvedValue({ data: null, error: { message: 'permission denied' } });
    await expect(listSessionSummaries()).rejects.toThrow('permission denied');
  });
});

// The home page fired this query once per consumer - useProblemProgress and SessionHistory
// mount in the same commit - so a signed-in load issued two byte-identical requests.
describe('listSessionSummaries in-flight dedupe', () => {
  it('issues one query when two callers overlap', async () => {
    await Promise.all([listSessionSummaries(), listSessionSummaries()]);
    expect(from).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('resolves every overlapping caller with the same contents', async () => {
    const [a, b] = await Promise.all([listSessionSummaries(), listSessionSummaries()]);
    expect(a).toEqual(b);
    expect(a).toHaveLength(1);
  });

  // Callers own their list independently: SessionHistory removes rows as the user deletes
  // them, and that must not be visible to the solved-badge consumer.
  it('hands each caller its own array instance', async () => {
    const [a, b] = await Promise.all([listSessionSummaries(), listSessionSummaries()]);
    expect(a).not.toBe(b);
  });

  // The guard against this becoming a cache. Solving a problem then navigating home must
  // refetch, or the solved badge never appears.
  it('issues a fresh query once the previous one has settled', async () => {
    await listSessionSummaries();
    await listSessionSummaries();
    expect(select).toHaveBeenCalledTimes(2);
  });

  it('rejects every overlapping caller when the query fails', async () => {
    order.mockResolvedValue({ data: null, error: { message: 'permission denied' } });
    const a = listSessionSummaries();
    const b = listSessionSummaries();
    await expect(a).rejects.toThrow('permission denied');
    await expect(b).rejects.toThrow('permission denied');
    expect(select).toHaveBeenCalledTimes(1);
  });

  // A failed request must not latch: the next caller has to be able to retry.
  it('retries after a failure instead of latching the rejection', async () => {
    order.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(listSessionSummaries()).rejects.toThrow('boom');

    order.mockResolvedValue({ data: [row()], error: null });
    await expect(listSessionSummaries()).resolves.toHaveLength(1);
    expect(select).toHaveBeenCalledTimes(2);
  });
});

describe('summaryFromRow', () => {
  // A missing or ungranted column arrives as null/undefined; it must not render a
  // Replay link to an empty player, so it degrades to "not replayable".
  it('treats a null keystroke_count as zero', () => {
    expect(summaryFromRow(row({ keystroke_count: null }) as never).keystrokeCount).toBe(0);
  });

  it('treats a null is_public as false', () => {
    expect(summaryFromRow(row({ is_public: null }) as never).isPublic).toBe(false);
  });

  it('preserves a null duration rather than coercing it to zero', () => {
    expect(summaryFromRow(row({ duration_ms: null }) as never).durationMs).toBeNull();
  });
});

describe('getSession', () => {
  it("looks only among the caller's own sessions", async () => {
    await getSession('sess-1');
    expect(eq).toHaveBeenCalledWith('id', 'sess-1');
    expect(eq).toHaveBeenCalledWith('user_id', 'user-1');
  });

  // A visitor whose link has been unshared lands here. They have no access to the table,
  // so asking would show them a raw "permission denied" instead of "not found".
  it('returns null without querying when nobody is signed in', async () => {
    getAuthSession.mockResolvedValue({ data: { session: null } });
    await expect(getSession('sess-1')).resolves.toBeNull();
    expect(from).not.toHaveBeenCalled();
  });
});

describe('getSharedReplay', () => {
  it('asks the database function by id and never reads the table', async () => {
    maybeSingle.mockResolvedValue({
      data: { ...row(), code: 'x = 1', keystrokes: null },
      error: null,
    });
    const replay = await getSharedReplay('sess-1');
    expect(rpc).toHaveBeenCalledWith('get_shared_replay', { p_session_id: 'sess-1' });
    expect(from).not.toHaveBeenCalled();
    expect(replay).toMatchObject({ id: 'sess-1', problemId: 'two-sum', code: 'x = 1', keystrokes: [] });
  });

  it('returns null for a session that is not shared', async () => {
    await expect(getSharedReplay('sess-1')).resolves.toBeNull();
  });

  it('reports a failed lookup rather than calling it not found', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { message: 'offline' } });
    await expect(getSharedReplay('sess-1')).rejects.toThrow('offline');
  });
});
