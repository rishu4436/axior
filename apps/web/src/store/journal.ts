"use client";
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { JournalNote } from "@axior/babygecko";

/** Local journal notes and tags (§11), keyed by receipt id / signature. Stored in this browser only; never sent anywhere. */
interface JournalState {
  notes: Record<string, JournalNote>;
  setNote: (id: string, n: JournalNote) => void;
  clear: () => void;
}
export const useJournal = create<JournalState>()(
  persist(
    (set, get) => ({
      notes: {},
      setNote: (id, n) => {
        const next = { ...get().notes };
        if (!n.note.trim() && !n.tags.length) delete next[id]; else next[id] = { note: n.note.slice(0, 500), tags: n.tags };
        set({ notes: next });
      },
      clear: () => set({ notes: {} }),
    }),
    { name: "axior-journal", storage: createJSONStorage(() => localStorage), version: 1 },
  ),
);
