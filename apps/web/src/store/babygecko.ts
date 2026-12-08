"use client";
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { BgTab } from "@axior/intelligence/babygecko";

export type BgMode = "mini" | "brief" | "deep";

interface BgState {
  mode: BgMode;
  pinned: boolean;
  autoOpen: boolean;
  tab: BgTab;
  /** Asset BabyGecko follows on pages without a ticker (the last one the user viewed). */
  assetId: string;
  /** Last asset the quick brief auto-opened for (auto-open fires once per newly selected ticker). */
  autoOpenedFor: string | null;
  dismissed: string[];
  /** Order size the user typed in the trade ticket (not persisted). Used only for the liquidity warning. */
  ticket: { assetId: string; notionalUsd: number } | null;
  set: (p: Partial<BgState>) => void;
  dismiss: (key: string) => void;
}

export const useBabyGecko = create<BgState>()(
  persist(
    (set, get) => ({
      mode: "mini", pinned: false, autoOpen: true, tab: "brief", assetId: "sol", autoOpenedFor: null, dismissed: [], ticket: null,
      set: (p) => set(p),
      dismiss: (k) => set({ dismissed: [k, ...get().dismissed.filter((x) => x !== k)].slice(0, 200) }),
    }),
    {
      name: "axior:babygecko:v1",
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ mode: s.mode, pinned: s.pinned, autoOpen: s.autoOpen, tab: s.tab, assetId: s.assetId, autoOpenedFor: s.autoOpenedFor, dismissed: s.dismissed }),
    },
  ),
);
