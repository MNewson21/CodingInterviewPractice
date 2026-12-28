import { create } from 'zustand';
import type { Problem } from '../types/problem';
import { listUserProblems } from '../features/problems/userProblems.api';

/**
 * The signed-in user's own problems. Read it through `useCustomProblems`, which checks
 * `ownerId` against the current user; the raw state can still hold the previous user's
 * problems for a moment after an account switch.
 */
interface ProblemsState {
  /** Whose problems these are: a user id, null for a guest, undefined before any load. */
  ownerId: string | null | undefined;
  custom: Problem[];
  loaded: boolean;
  loading: boolean;
  error: string | null;
  /** Load `userId`'s problems, once per user. Null (a guest) settles on an empty list. */
  load: (userId: string | null) => Promise<void>;
  addCustom: (p: Problem) => void;
  updateCustom: (p: Problem) => void;
  removeCustom: (id: string) => void;
}

export const useProblemsStore = create<ProblemsState>((set, get) => ({
  ownerId: undefined,
  custom: [],
  loaded: false,
  loading: false,
  error: null,
  load: async (userId) => {
    const s = get();
    // A failed load is not "done": the next page to ask tries again.
    if (s.ownerId === userId && (s.loading || (s.loaded && !s.error))) return;

    // A guest has none, so there is nothing to ask the server for.
    if (userId === null) {
      set({ ownerId: null, custom: [], loaded: true, loading: false, error: null });
      return;
    }

    set({ ownerId: userId, custom: [], loaded: false, loading: true, error: null });
    try {
      const custom = await listUserProblems();
      // The user may have signed out or switched while this was in flight.
      if (get().ownerId === userId) set({ custom, loaded: true, loading: false });
    } catch (e) {
      if (get().ownerId === userId) {
        set({ error: e instanceof Error ? e.message : String(e), loaded: true, loading: false });
      }
    }
  },
  addCustom: (p) => set((s) => ({ custom: [p, ...s.custom] })),
  updateCustom: (p) => set((s) => ({ custom: s.custom.map((x) => (x.id === p.id ? p : x)) })),
  removeCustom: (id) => set((s) => ({ custom: s.custom.filter((p) => p.id !== id) })),
}));
