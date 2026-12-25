/**
 * Who can read what, checked against the real migrations on a real Postgres (PGlite runs
 * one in-process, so this needs no server). The app's other tests mock Supabase, which
 * means they cannot notice a policy or grant that is wrong - and both holes these tests
 * pin were exactly that: SQL that read correctly and did something else.
 *
 * The setup copies the parts of a Supabase project the migrations depend on. The default
 * privileges matter most: Supabase grants every new table and function to `anon` and
 * `authenticated` by name, which plain Postgres does not, so without them a missing
 * revoke would pass here and be open in production.
 */
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const files = import.meta.glob<string>('../../../supabase/migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const migrations = Object.keys(files)
  .sort()
  .map((path) => ({ name: path.split('/').pop()!, sql: files[path]! }));

const SUPABASE_BASELINE = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public, auth to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

const ALICE = '00000000-0000-0000-0000-00000000000a';
const BOB = '00000000-0000-0000-0000-00000000000b';
const SHARED = '10000000-0000-0000-0000-000000000001';
const PRIVATE = '10000000-0000-0000-0000-000000000002';

/** Alice has one shared and one private session; Bob has none. */
async function database(upTo = '9999'): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SUPABASE_BASELINE);
  for (const m of migrations) if (m.name.slice(0, 4) <= upTo) await db.exec(m.sql);
  await db.exec(`
    insert into auth.users values ('${ALICE}'), ('${BOB}');
    insert into public.sessions (id, user_id, problem_id, language, code, ai_review, is_public) values
      ('${SHARED}', '${ALICE}', 'two-sum', 'python', 'shared code', '{"score": 3}', true),
      ('${PRIVATE}', '${ALICE}', 'lru-cache', 'python', 'private code', null, false);
  `);
  return db;
}

type Role = 'anon' | 'authenticated' | 'service_role';

/** Runs one query the way PostgREST does: as a role, with the caller's id in the claims. */
async function as(db: PGlite, role: Role, sql: string, userId = '') {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    await tx.exec(`set local role ${role}`);
    return (await tx.query<Record<string, unknown>>(sql)).rows;
  });
}

const sharedReplay = (id: string) => `select * from public.get_shared_replay('${id}')`;

describe('database access', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await database();
  }, 60_000);
  afterAll(() => db.close());

  describe('shared sessions', () => {
    it('opens a shared session by id, signed in or not', async () => {
      for (const rows of [
        await as(db, 'anon', sharedReplay(SHARED)),
        await as(db, 'authenticated', sharedReplay(SHARED), BOB),
      ]) {
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ id: SHARED, code: 'shared code' });
      }
    });

    it("never hands over the owner's id or their AI review", async () => {
      const [row] = await as(db, 'anon', sharedReplay(SHARED));
      expect(Object.keys(row!).sort()).toEqual(
        ['code', 'created_at', 'duration_ms', 'id', 'keystrokes', 'language', 'problem_id', 'status'],
      );
    });

    it('returns nothing for a private session, even with its id', async () => {
      expect(await as(db, 'anon', sharedReplay(PRIVATE))).toEqual([]);
      expect(await as(db, 'authenticated', sharedReplay(PRIVATE), BOB)).toEqual([]);
    });

    it('cannot be listed without an id', async () => {
      await expect(as(db, 'anon', 'select id from public.sessions')).rejects.toThrow(/permission denied/);
      expect(await as(db, 'authenticated', 'select id from public.sessions', BOB)).toEqual([]);
    });

    it('still lets the owner read, share and unshare their own', async () => {
      expect(await as(db, 'authenticated', 'select id from public.sessions', ALICE)).toHaveLength(2);
      const setShared = (on: boolean) =>
        as(db, 'authenticated', `update public.sessions set is_public = ${on} where id = '${PRIVATE}' returning id`, ALICE);

      expect(await setShared(true)).toHaveLength(1);
      expect(await as(db, 'anon', sharedReplay(PRIVATE))).toHaveLength(1);
      expect(await setShared(false)).toHaveLength(1);
      expect(await as(db, 'anon', sharedReplay(PRIVATE))).toEqual([]);
    });

    it("does not let another user change or delete someone's shared session", async () => {
      expect(await as(db, 'authenticated', `update public.sessions set code = 'x' where id = '${SHARED}' returning id`, BOB)).toEqual([]);
      expect(await as(db, 'authenticated', `delete from public.sessions where id = '${SHARED}' returning id`, BOB)).toEqual([]);
    });
  });

  describe('AI rate limiter', () => {
    const bump = `select public.check_rate_limit('ai-hint:user:x:w60', 1, 60) as allowed`;

    it('works for the service role the Edge Functions use', async () => {
      expect(await as(db, 'service_role', bump)).toEqual([{ allowed: true }]);
      expect(await as(db, 'service_role', bump)).toEqual([{ allowed: false }]);
    });

    it('cannot be called by clients', async () => {
      await expect(as(db, 'anon', bump)).rejects.toThrow(/permission denied/);
      await expect(as(db, 'authenticated', bump, BOB)).rejects.toThrow(/permission denied/);
    });
  });
});

// The database and the web app are released separately, so there is a window where 0007
// has run and the old app is still being served. Its shared links must keep working then.
describe('between migrations 0007 and 0008', () => {
  it('serves shared replays to both the old and the new app', async () => {
    const db = await database('0007');
    const oldApp = `select id, problem_id, language, code, status, duration_ms, keystrokes, created_at
      from public.sessions where id = '${SHARED}' and is_public`;
    expect(await as(db, 'anon', oldApp)).toHaveLength(1);
    expect(await as(db, 'anon', sharedReplay(SHARED))).toHaveLength(1);
    await db.close();
  }, 60_000);
});
