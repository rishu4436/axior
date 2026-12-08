"use client";
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { DEFAULT_THRESHOLDS, type Alert, type AlertEvent, type Thresholds } from "@axior/alerts";

interface AlertState {
  active: Record<string, Alert>;
  events: AlertEvent[];
  muted: string[];
  /** Asset ids the user opened in the terminal or RWA intelligence (most recent first, max 12). */
  investigated: string[];
  /** First Jupiter Perps rate observed per demo perp position (fraction / hour). */
  perpRateBaseline: Record<string, string>;
  thresholds: Thresholds;
  browserNotify: boolean;
  /** Level watches (§16) keyed "assetId:timeframe"; evaluated in-app while open. */
  levelWatches: Record<string, { assetId: string; timeframe: string; watchedSince: number }>;
  setLevelWatch: (assetId: string, timeframe: string, on: boolean) => void;
  lastEvaluatedAt: number | null;
  set: (p: Partial<AlertState>) => void;
  investigate: (assetId: string) => void;
  toggleMute: (key: string) => void;
}

export const useAlerts = create<AlertState>()(
  persist(
    (set, get) => ({
      active: {},
      events: [],
      muted: [],
      investigated: [],
      perpRateBaseline: {},
      thresholds: DEFAULT_THRESHOLDS,
      browserNotify: false,
      levelWatches: {},
      setLevelWatch: (assetId, timeframe, on) => { const k = `${assetId}:${timeframe}`; const { [k]: _, ...rest } = get().levelWatches; set({ levelWatches: on ? { ...rest, [k]: get().levelWatches[k] ?? { assetId, timeframe, watchedSince: Date.now() } } : rest }); },
      lastEvaluatedAt: null,
      set: (p) => set(p),
      investigate: (id) => { const cur = get().investigated; if (cur[0] !== id) set({ investigated: [id, ...cur.filter((x) => x !== id)].slice(0, 12) }); },
      toggleMute: (k) => set({ muted: get().muted.includes(k) ? get().muted.filter((x) => x !== k) : [...get().muted, k] }),
    }),
    {
      name: "axior:alerts:v1",
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ active: s.active, events: s.events.slice(0, 100), muted: s.muted, investigated: s.investigated, perpRateBaseline: s.perpRateBaseline, thresholds: s.thresholds, browserNotify: s.browserNotify, levelWatches: s.levelWatches }),
      merge: (p, c) => ({ ...c, ...(p as object), thresholds: { ...DEFAULT_THRESHOLDS, ...((p as Partial<AlertState>)?.thresholds ?? {}) } }),
    },
  ),
);
