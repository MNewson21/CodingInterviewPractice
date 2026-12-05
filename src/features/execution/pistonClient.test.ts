/**
 * The HTTP layer in front of the sandbox. Its whole job is deciding whether a failed
 * run is the solver's fault or the infrastructure's, and until now none of that was
 * covered: the module sat at 5% branch coverage because every other suite mocks
 * `executeCode` wholesale.
 *
 * Nothing here touches the network - `fetch` is stubbed per test. Two pieces of state
 * are module-level (`PISTON_URL`, read once at import, and the `runtimesCache`), so
 * each test imports a fresh instance rather than inheriting the previous one's cache.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Type-only: erased at compile time, so it does NOT create a second module instance
// whose PistonError class would fail the `instanceof` checks below.
import type { PistonError as PistonErrorT, PistonResponse } from './pistonClient';

const BASE = 'https://piston.test/api/v2';

/** A runtime list shaped like the real /runtimes response. */
const RUNTIMES = [
  { language: 'python', version: '3.12.0', aliases: ['py3', 'python3'] },
  { language: 'javascript', version: '20.11.1', aliases: ['node-javascript', 'js'] },
  { language: 'java', version: '15.0.2', aliases: [] },
  { language: 'c++', version: '10.2.0', aliases: ['cpp', 'g++'] },
];

const RUN_OK: PistonResponse = {
  run: { stdout: '42\n', stderr: '', code: 0, signal: null, output: '42\n' },
};

function ok(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function notOk(status: number, text = ''): Response {
  return {
    ok: status < 400,
    status,
    json: async () => ({}),
    text: async () => text,
  } as unknown as Response;
}

type Handler = () => Response | Promise<Response>;

/**
 * Stub `fetch`, routing by path so a test only states the leg it cares about. A handler
 * that throws stands in for a network-level failure, which is how real fetch reports one.
 */
function route(handlers: { runtimes?: Handler; execute?: Handler } = {}) {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit): Promise<Response> => {
    if (String(url).endsWith('/runtimes')) return (handlers.runtimes ?? (() => ok(RUNTIMES)))();
    return (handlers.execute ?? (() => ok(RUN_OK)))();
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/**
 * Fresh module instance, with the base URL pinned so assertions do not depend on whoever's
 * .env.local is on disk. `null` means "unset the variable", which is distinct from
 * "defaulted" - passing undefined would just re-select BASE via the default parameter.
 */
async function loadClient(url: string | null = BASE) {
  vi.resetModules();
  vi.stubEnv('VITE_PISTON_URL', url ?? undefined);
  return import('./pistonClient');
}

/** The error a rejected call threw. Fails the test if the call unexpectedly resolved. */
async function failure(p: Promise<unknown>): Promise<PistonErrorT> {
  try {
    await p;
  } catch (err) {
    return err as PistonErrorT;
  }
  throw new Error('expected the call to reject, but it resolved');
}

/** Shorthand for the common "run some Python" call. */
function run(executeCode: (p: { language: 'python' | 'java' | 'cpp'; code: string; stdin: string }) => Promise<PistonResponse>) {
  return executeCode({ language: 'python', code: 'print(42)', stdin: '' });
}

/** Every URL fetch was called with, in order. */
function urls(fetchMock: ReturnType<typeof route>): string[] {
  return fetchMock.mock.calls.map((c) => String(c[0]));
}

/** The JSON body of the first POST to /execute. */
function executeBody(fetchMock: ReturnType<typeof route>): Record<string, unknown> {
  const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/execute'));
  if (!call) throw new Error('/execute was never called');
  return JSON.parse(String(call[1]?.body)) as Record<string, unknown>;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// ---- reaching the service -------------------------------------------------

describe('reaching the service', () => {
  it('reports a network-level failure as unavailable', async () => {
    route({
      runtimes: () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const { executeCode, PistonError } = await loadClient();

    const err = await failure(run(executeCode));
    expect(err).toBeInstanceOf(PistonError);
    expect(err.kind).toBe('unavailable');
    expect(err.message).toMatch(/could not reach/i);
  });

  it('reports an aborted request as unavailable, saying it timed out', async () => {
    route({
      runtimes: () => {
        // What AbortSignal.timeout rejects with once REQUEST_TIMEOUT_MS elapses.
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      },
    });
    const { executeCode, PistonError } = await loadClient();

    const err = await failure(run(executeCode));
    expect(err).toBeInstanceOf(PistonError);
    expect(err.kind).toBe('unavailable');
    expect(err.message).toMatch(/did not respond in time/i);
  });

  it('gives every request an abort signal, so a black-holed host cannot hang the Run button', async () => {
    const fetchMock = route();
    const { executeCode } = await loadClient();
    await run(executeCode);

    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(init?.signal?.aborted).toBe(false);
    }
  });

  it('reports a 429 on the runtimes lookup as rate-limited', async () => {
    route({ runtimes: () => notOk(429) });
    const { executeCode } = await loadClient();

    expect((await failure(run(executeCode))).kind).toBe('rate-limited');
  });

  it('reports a 429 on execute as rate-limited', async () => {
    route({ execute: () => notOk(429) });
    const { executeCode } = await loadClient();

    expect((await failure(run(executeCode))).kind).toBe('rate-limited');
  });

  it('targets the configured base URL', async () => {
    const fetchMock = route();
    const { executeCode } = await loadClient();
    await run(executeCode);

    expect(urls(fetchMock)).toEqual([`${BASE}/runtimes`, `${BASE}/execute`]);
  });

  it('falls back to the public endpoint when VITE_PISTON_URL is unset', async () => {
    const fetchMock = route();
    const { executeCode } = await loadClient(null);
    await run(executeCode);

    expect(urls(fetchMock)[0]).toBe('https://emkc.org/api/v2/piston/runtimes');
  });
});

// ---- the runtime list -----------------------------------------------------

describe('the runtime list', () => {
  it('is fetched once and reused across runs', async () => {
    const fetchMock = route();
    const { executeCode } = await loadClient();

    await run(executeCode);
    await run(executeCode);

    expect(urls(fetchMock).filter((u) => u.endsWith('/runtimes'))).toHaveLength(1);
    expect(urls(fetchMock).filter((u) => u.endsWith('/execute'))).toHaveLength(2);
  });

  it('is re-fetched after a failed lookup, so a recovering box needs no reload', async () => {
    let up = false;
    route({
      runtimes: () => {
        if (!up) throw new TypeError('Failed to fetch');
        return ok(RUNTIMES);
      },
    });
    const { executeCode } = await loadClient();

    expect((await failure(run(executeCode))).kind).toBe('unavailable');

    up = true;
    await expect(run(executeCode)).resolves.toEqual(RUN_OK);
  });

  it('is not cached when the box is up but has no runtimes installed', async () => {
    // The Piston image ships empty; this is a freshly started container pre-setup.
    let provisioned = false;
    route({ runtimes: () => ok(provisioned ? RUNTIMES : []) });
    const { executeCode } = await loadClient();

    const err = await failure(run(executeCode));
    expect(err.kind).toBe('unavailable');
    expect(err.message).toMatch(/no language runtimes installed/i);

    // The whole point of not caching `[]`: installing the packages fixes the open tab.
    provisioned = true;
    await expect(run(executeCode)).resolves.toEqual(RUN_OK);
  });

  it('treats a non-array body as the service being unavailable', async () => {
    // A reverse proxy answering 200 with its own error page, rather than Piston.
    route({ runtimes: () => ok({ message: 'Bad Gateway' }) });
    const { executeCode, PistonError } = await loadClient();

    const err = await failure(run(executeCode));
    expect(err).toBeInstanceOf(PistonError);
    expect(err.kind).toBe('unavailable');
  });

  it('treats an unparseable body as the service being unavailable', async () => {
    route({
      runtimes: () =>
        ({
          ok: true,
          status: 200,
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON');
          },
        }) as unknown as Response,
    });
    const { executeCode } = await loadClient();

    expect((await failure(run(executeCode))).kind).toBe('unavailable');
  });

  it('surfaces a non-OK runtimes response with its status', async () => {
    route({ runtimes: () => notOk(502) });
    const { executeCode } = await loadClient();

    expect((await failure(run(executeCode))).message).toMatch(/runtimes \(502\)/);
  });
});

// ---- resolving a language -------------------------------------------------

describe('resolving a language to a version', () => {
  it('matches a runtime by alias when the reported language name differs', async () => {
    const fetchMock = route({
      runtimes: () => ok([{ language: 'node', version: '20.11.1', aliases: ['javascript', 'js'] }]),
    });
    const { executeCode } = await loadClient();

    await executeCode({ language: 'javascript', code: 'console.log(42)', stdin: '' });

    expect(executeBody(fetchMock).version).toBe('20.11.1');
  });

  it('survives a runtime entry that reports no aliases at all', async () => {
    const fetchMock = route({ runtimes: () => ok([{ language: 'python', version: '3.12.0' }]) });
    const { executeCode } = await loadClient();

    await run(executeCode);

    expect(executeBody(fetchMock).version).toBe('3.12.0');
  });

  it('reports a toolchain the box lacks as language-missing, naming it and the fix', async () => {
    // The small-box default in setup-piston.sh: Python/JS/TS only, no Java, no C++.
    route({ runtimes: () => ok(RUNTIMES.filter((r) => r.language === 'python')) });
    const { executeCode, PistonError } = await loadClient();

    const err = await failure(executeCode({ language: 'cpp', code: 'int main(){}', stdin: '' }));
    expect(err).toBeInstanceOf(PistonError);
    expect(err.kind).toBe('language-missing');
    expect(err.message).toMatch(/^C\+\+ is not installed/);
    expect(err.message).toMatch(/setup-piston\.sh/);
  });

  it('never classifies a missing toolchain as a runtime error', async () => {
    // runTests puts 'runtime' errors on every test row; this one belongs on the panel once.
    route({ runtimes: () => ok(RUNTIMES.filter((r) => r.language === 'python')) });
    const { executeCode } = await loadClient();

    const err = await failure(executeCode({ language: 'java', code: 'class Main {}', stdin: '' }));
    expect(err.kind).not.toBe('runtime');
    expect(err.message).toMatch(/^Java is not installed/);
  });

  it('does not call execute at all when the language is missing', async () => {
    const fetchMock = route({ runtimes: () => ok(RUNTIMES.filter((r) => r.language === 'python')) });
    const { executeCode } = await loadClient();

    await failure(executeCode({ language: 'java', code: 'class Main {}', stdin: '' }));

    expect(urls(fetchMock).some((u) => u.endsWith('/execute'))).toBe(false);
  });
});

// ---- executing ------------------------------------------------------------

describe('executing code', () => {
  it('posts the source, stdin and resolved version', async () => {
    const fetchMock = route();
    const { executeCode } = await loadClient();

    await executeCode({ language: 'python', code: 'print(input())', stdin: '23\n' });

    const body = executeBody(fetchMock);
    expect(body).toMatchObject({
      language: 'python',
      version: '3.12.0',
      stdin: '23\n',
      files: [{ name: 'main.py', content: 'print(input())' }],
    });
  });

  it('sends the Piston language name and file name that pick the right toolchain', async () => {
    const fetchMock = route();
    const { executeCode } = await loadClient();

    // C++ is 'c++' to Piston, not 'cpp', and Java's single-file launcher needs Main.java.
    await executeCode({ language: 'cpp', code: 'int main(){}', stdin: '' });
    expect(executeBody(fetchMock)).toMatchObject({
      language: 'c++',
      version: '10.2.0',
      files: [{ name: 'main.cpp', content: 'int main(){}' }],
    });

    const second = route();
    const { executeCode: executeAgain } = await loadClient();
    await executeAgain({ language: 'java', code: 'class Main {}', stdin: '' });
    expect(executeBody(second)).toMatchObject({
      language: 'java',
      files: [{ name: 'Main.java', content: 'class Main {}' }],
    });
  });

  it('sends resource limits within Piston stock ceilings, so an un-tuned box accepts them', async () => {
    const fetchMock = route();
    const { executeCode } = await loadClient();
    await run(executeCode);

    const body = executeBody(fetchMock);
    // Piston REJECTS any request value above its configured ceiling; stock is 3000/10000.
    expect(body.run_timeout).toBeLessThanOrEqual(3_000);
    expect(body.compile_timeout).toBeLessThanOrEqual(10_000);
    expect(body.run_memory_limit).toBe(256 * 1024 * 1024);
    expect(body.compile_memory_limit).toBe(256 * 1024 * 1024);
  });

  it('returns both stages when the language compiles first', async () => {
    const compiled: PistonResponse = {
      compile: { stdout: '', stderr: 'warning: unused', code: 0, signal: null, output: 'warning: unused' },
      run: RUN_OK.run,
    };
    route({ execute: () => ok(compiled) });
    const { executeCode } = await loadClient();

    await expect(executeCode({ language: 'cpp', code: 'int main(){}', stdin: '' })).resolves.toEqual(compiled);
  });

  it('reports a non-OK execute as a runtime error carrying the status and body', async () => {
    route({ execute: () => notOk(500, 'container exploded') });
    const { executeCode, PistonError } = await loadClient();

    const err = await failure(run(executeCode));
    expect(err).toBeInstanceOf(PistonError);
    expect(err.kind).toBe('runtime');
    expect(err.message).toBe('Execution failed (500): container exploded');
  });

  it('still reports a runtime error when the failure body cannot be read', async () => {
    route({
      execute: () =>
        ({
          ok: false,
          status: 503,
          text: async () => {
            throw new TypeError('body already consumed');
          },
        }) as unknown as Response,
    });
    const { executeCode } = await loadClient();

    const err = await failure(run(executeCode));
    expect(err.kind).toBe('runtime');
    expect(err.message).toMatch(/\(503\)/);
  });
});
