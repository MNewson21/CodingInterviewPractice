/**
 * Who can read what, checked against the real migrations on a real Postgres (PGlite runs
 * one in-process, so this needs no server). The app's other tests mock Supabase, which
 * means they cannot notice a policy or grant that is wrong - and the hole this pins was
 * exactly that: SQL that read correctly and did something else.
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
  .map((path) => files[path]!);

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

const BOB = '00000000-0000-0000-0000-00000000000b';

async function database(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SUPABASE_BASELINE);
  for (const m of migrations) await db.exec(m);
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

describe('database access', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await database();
  }, 60_000);
  afterAll(() => db.close());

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
