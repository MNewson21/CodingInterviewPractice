import { create } from 'zustand';

interface SessionState {
  /** Id of the persisted session for the current attempt, if saved. */
  currentSessionId: string | null;
  saving: boolean;
  /** Set when the open attempt came from an unsaved draft: how old it was, in words. */
  restoredFrom: string | null;
  setCurrentSessionId: (id: string | null) => void;
  setSaving: (saving: boolean) => void;
  setRestoredFrom: (restoredFrom: string | null) => void;
}

export const useSessionStore = create<SessionState>((set) => ({
  currentSessionId: null,
  saving: false,
  restoredFrom: null,
  setCurrentSessionId: (currentSessionId) => set({ currentSessionId }),
  setSaving: (saving) => set({ saving }),
  setRestoredFrom: (restoredFrom) => set({ restoredFrom }),
}));
