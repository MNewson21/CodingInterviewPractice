import { LANGUAGE_LABELS } from '../../lib/languages';
import type { Language } from '../../types/problem';

// Configurable so the app can target a self-hosted Piston, a whitelisted
// public instance, or a proxy. Default is the public emkc endpoint
// (whitelist-only since 2026-02-15 — override via VITE_PISTON_URL).
const PISTON_URL = import.meta.env.VITE_PISTON_URL ?? 'https://emkc.org/api/v2/piston';

// Our language ids -> Piston language names.
const PISTON_LANGUAGE: Record<Language, string> = {
  javascript: 'javascript',
  typescript: 'typescript',
  python: 'python',
  java: 'java',
  cpp: 'c++',
};

// File names help Piston pick the right toolchain (esp. Java/C++).
const FILE_NAME: Record<Language, string> = {
  javascript: 'main.js',
  typescript: 'main.ts',
  python: 'main.py',
  java: 'Main.java',
  cpp: 'main.cpp',
};

// Per-request resource limits sent on every /execute. These are defence-in-depth:
// the authoritative caps live in the Piston server config + reverse proxy, but
// sending sane limits from the client keeps a single
// runaway submission from tying up a worker even on legitimate traffic.
//
// Piston REJECTS any request value that exceeds its configured ceiling, so these must
// stay <= the box's PISTON_RUN_TIMEOUT / PISTON_COMPILE_TIMEOUT. We use Piston's stock
// defaults (3000ms run, 10000ms compile) so the app works against an un-tuned box too.
const RUN_TIMEOUT_MS = 3_000;
const COMPILE_TIMEOUT_MS = 10_000;
const MEMORY_LIMIT_BYTES = 256 * 1024 * 1024; // 256 MB per run/compile

// Client-side ceiling on how long we wait for any single Piston request. Without
// this, a black-holed host (e.g. a stopped box whose firewall drops packets rather
// than refusing) leaves the fetch pending indefinitely and the Run button spins
// forever. Sits comfortably above COMPILE_TIMEOUT_MS so a legitimately slow
// compile+run still completes before we abort.
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Distinguishes infrastructure failures from real run/compile errors so the UI can react.
 *
 *   unavailable       the host is unreachable, timed out, or has no runtimes at all
 *   rate-limited      the host is up but shedding our requests
 *   language-missing  the host is up and provisioned, just not with this toolchain
 *   runtime           /execute itself answered with an error for this submission
 *
 * Only 'runtime' says anything about the code that was submitted; `runTests` keys off
 * that to decide whether a failure belongs on every test row or on the panel once.
 */
export type PistonErrorKind = 'unavailable' | 'rate-limited' | 'language-missing' | 'runtime';

export class PistonError extends Error {
  kind: PistonErrorKind;
  constructor(kind: PistonErrorKind, message: string) {
    super(message);
    this.name = 'PistonError';
    this.kind = kind;
  }
}

/** fetch wrapper that maps network failures, timeouts, and rate-limits onto typed PistonErrors. */
async function pistonFetch(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${PISTON_URL}${path}`, {
      ...init,
      // Abort the request if the host never responds so a black-holed target
      // surfaces as an 'unavailable' error instead of hanging the Run button.
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    // Timeout (AbortSignal.timeout throws a TimeoutError) or a network-level failure:
    // container down, wrong URL, offline, or blocked by CORS.
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      throw new PistonError('unavailable', 'The code-execution service did not respond in time.');
    }
    throw new PistonError('unavailable', 'Could not reach the code-execution service.');
  }
  if (res.status === 429) {
    throw new PistonError('rate-limited', 'Code-execution service is rate-limited.');
  }
  return res;
}

interface Runtime {
  language: string;
  version: string;
  /** Optional on purpose: getRuntimes only proves the body is a non-empty array. */
  aliases?: string[];
}

// Piston requires an explicit version per language; fetch the list once and cache.
// Only a list we can actually resolve against is ever cached - see getRuntimes.
let runtimesCache: Runtime[] | null = null;

async function getRuntimes(): Promise<Runtime[]> {
  if (runtimesCache) return runtimesCache;
  const res = await pistonFetch('/runtimes');
  if (!res.ok) throw new PistonError('unavailable', `Failed to load Piston runtimes (${res.status}).`);
  const body: unknown = await res.json().catch(() => null);

  // Refuse to cache a list we cannot resolve anything against. The Piston image ships
  // with ZERO runtimes installed (scripts/setup-piston.sh adds them), so a box that is
  // up but not yet provisioned answers `[]` — caching that would pin every language to
  // "missing" for the life of the tab, including after the packages land. A non-array
  // body is worse: an HTML error page served with 200 by a reverse proxy would make
  // `.find` throw a TypeError no caller is expecting. Throwing without caching means
  // the next Run re-asks, so a box that gets fixed starts working without a reload.
  if (!Array.isArray(body) || body.length === 0) {
    throw new PistonError('unavailable', 'The code-execution service has no language runtimes installed.');
  }

  runtimesCache = body as Runtime[];
  return runtimesCache;
}

async function resolveVersion(language: Language): Promise<string> {
  const target = PISTON_LANGUAGE[language];
  const runtimes = await getRuntimes();
  const match = runtimes.find((r) => r.language === target || r.aliases?.includes(target));

  // A reachable, provisioned sandbox that simply lacks this one toolchain. Typed as an
  // infrastructure failure rather than a 'runtime' one so runTests reports it once,
  // instead of hanging an identical "no runtime" stderr off every test case as though
  // the submission were at fault. Routine rather than exotic: the small-box default in
  // scripts/setup-piston.sh installs Python/JS/TS only, because the Java and C++
  // toolchains do not fit comfortably on a 1 GB instance.
  if (!match) {
    throw new PistonError(
      'language-missing',
      `${LANGUAGE_LABELS[language]} is not installed on the code-execution service. ` +
        'Install that runtime on the sandbox (scripts/setup-piston.sh), or switch language.',
    );
  }

  return match.version;
}

export interface PistonRunStage {
  stdout: string;
  stderr: string;
  code: number | null;
  signal: string | null;
  output: string;
}

export interface PistonResponse {
  run: PistonRunStage;
  compile?: PistonRunStage;
}

export async function executeCode(params: {
  language: Language;
  code: string;
  stdin: string;
}): Promise<PistonResponse> {
  const { language, code, stdin } = params;
  const version = await resolveVersion(language);

  const res = await pistonFetch('/execute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      language: PISTON_LANGUAGE[language],
      version,
      files: [{ name: FILE_NAME[language], content: code }],
      stdin,
      run_timeout: RUN_TIMEOUT_MS,
      compile_timeout: COMPILE_TIMEOUT_MS,
      run_memory_limit: MEMORY_LIMIT_BYTES,
      compile_memory_limit: MEMORY_LIMIT_BYTES,
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new PistonError('runtime', `Execution failed (${res.status}): ${text}`);
  }

  return (await res.json()) as PistonResponse;
}
