/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeystrokeEvent } from '../../types/session';
import {
  clearDrafts,
  clearDraftsOf,
  DRAFT_MAX_AGE_MS,
  latestDraft,
  readDraft,
  writeDraft,
  type Draft,
  type DraftSlot,
} from './drafts';

const GUEST: DraftSlot = { owner: null, problemId: 'two-sum', sessionId: null };
const ALICE: DraftSlot = { ...GUEST, owner: 'alice' };
const BOB: DraftSlot = { ...GUEST, owner: 'bob' };
const STARTER = 'def solve():\n    pass';

function draft(overrides: Partial<Draft> = {}): Draft {
  return {
    language: 'python', code: 'mine', keystrokes: [], elapsedMs: 5000, savedAt: Date.now(),
    usedAt: Date.now(), base: null,
    ...overrides,
  };
}

const edit: KeystrokeEvent = {
  t: 10, range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 }, text: 'x', rangeLength: 0,
};

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('whose drafts are found', () => {
  it('hands a guest\'s work to the user who signs in', () => {
    writeDraft(GUEST, draft({ code: 'as guest' }), STARTER);
    expect(latestDraft(ALICE)?.code).toBe('as guest');
  });

  it("never shows one user's work to another user or to a guest", () => {
    writeDraft(ALICE, draft({ code: 'private' }), STARTER);
    expect(latestDraft(BOB)).toBeNull();
    expect(latestDraft(GUEST)).toBeNull();
    expect(latestDraft(ALICE)?.code).toBe('private');
  });

  it('keeps problems, saved sessions and languages apart', () => {
    writeDraft(ALICE, draft(), STARTER);
    expect(latestDraft({ ...ALICE, problemId: 'lru-cache' })).toBeNull();
    expect(latestDraft({ ...ALICE, sessionId: 'sess-1' })).toBeNull();
    expect(readDraft(ALICE, 'java')).toBeNull();
  });

  it('opens the one last on screen, even if another was edited since', () => {
    const now = Date.now();
    writeDraft(ALICE, draft({ language: 'python', code: 'old', usedAt: now - 2000 }), STARTER);
    writeDraft(ALICE, draft({ language: 'java', code: 'last seen', savedAt: now - 9000, usedAt: now }), STARTER);
    writeDraft(GUEST, draft({ language: 'python', code: 'newer', usedAt: now - 1000 }), STARTER);
    expect(latestDraft(ALICE)?.code).toBe('last seen');
    expect(readDraft(ALICE, 'python')?.code).toBe('newer');
  });
});

describe('forgetting drafts', () => {
  it('clears an attempt in every language, or only the one asked for', () => {
    writeDraft(ALICE, draft({ language: 'python' }), STARTER);
    writeDraft(ALICE, draft({ language: 'java' }), STARTER);
    clearDrafts(ALICE, 'python');
    expect(latestDraft(ALICE)?.language).toBe('java');
    clearDrafts(ALICE);
    expect(latestDraft(ALICE)).toBeNull();
  });

  it("clears one user's drafts without touching another's or other settings", () => {
    writeDraft(ALICE, draft(), STARTER);
    writeDraft(BOB, draft({ code: "bob's" }), STARTER);
    localStorage.setItem('cip-editor-theme', '{}');
    clearDraftsOf('alice');
    expect(latestDraft(ALICE)).toBeNull();
    expect(latestDraft(BOB)?.code).toBe("bob's");
    expect(localStorage.getItem('cip-editor-theme')).toBe('{}');
  });

  it('drops a draft once it is a month old', () => {
    writeDraft(ALICE, draft({ usedAt: Date.now() - DRAFT_MAX_AGE_MS - 1000 }), STARTER);
    expect(latestDraft(ALICE)).toBeNull();
    expect(localStorage.length).toBe(0);
  });
});

describe('when storage misbehaves', () => {
  it('ignores a draft it cannot understand', () => {
    writeDraft(ALICE, draft(), STARTER);
    const key = localStorage.key(0)!;
    for (const junk of ['not json', 'null', '{"code":1}', '{"language":"cobol","code":"x"}']) {
      localStorage.setItem(key, junk);
      expect(latestDraft(ALICE)).toBeNull();
    }
  });

  it('carries on when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => writeDraft(ALICE, draft(), STARTER)).not.toThrow();
    expect(latestDraft(ALICE)).toBeNull();
  });

  it('keeps the code when there is no room for the keystrokes', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    setItem.mockImplementationOnce(() => { throw new DOMException('full', 'QuotaExceededError'); });
    writeDraft(ALICE, draft({ code: 'a\nb', keystrokes: [edit, edit] }), STARTER);

    // One edit replacing all of the starter with the code, so a replay still adds up.
    const kept = latestDraft(ALICE)!;
    expect(kept.code).toBe('a\nb');
    expect(kept.keystrokes).toEqual([
      { t: 0, range: { startLine: 1, startCol: 1, endLine: 2, endCol: 9 }, text: 'a\nb', rangeLength: STARTER.length },
    ]);
  });

  it('shortens a very long keystroke log instead of filling the storage', () => {
    writeDraft(ALICE, draft({ keystrokes: Array.from({ length: 10_000 }, () => edit) }), STARTER);
    expect(localStorage.getItem(localStorage.key(0)!)!.length).toBeLessThan(1000);
    expect(latestDraft(ALICE)?.keystrokes).toHaveLength(1);
  });
});
