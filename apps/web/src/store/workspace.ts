"use client";
import { create } from "zustand";

/**
 * Typed workspace context (spec §4): populated from real router/selection events, never from screen scraping.
 * `version` increments on every page/market change so late assistant results can't be applied to the wrong context.
 * Holds only BabyGecko's own chart overlays; it never touches orders, positions, manual drawings or execution state.
 */
export interface AssistantZone { kind: "support" | "resistance"; low: number; high: number; label: string; /** Candle interval the zone was computed on (absent = "1D"). */ timeframe?: string }
export interface AssistantFib { timeframe: string; direction: "UP" | "DOWN"; high: { price: number; time: number }; low: { price: number; time: number }; levels: { ratio: number; price: number }[]; sourceAt: string | null }
export interface AssistantOverlay { marketId: string; timeframe: string; evidenceId: string; zones: AssistantZone[]; sourceAt: string | null; drawnAt: number; fib?: AssistantFib }

interface WorkspaceCtxState {
  /** Per page-load id, so persisted chat from an earlier visit is never shown as current. */
  session: string;
  version: number;
  pathname: string;
  marketId: string | null;
  /** Wallet connect menu open, wallet connecting, or a transaction waiting on the wallet: the assistant stays out of the way. */
  walletDialogs: Record<string, boolean>;
  overlays: Record<string, AssistantOverlay>;
  setRoute: (pathname: string, marketId: string | null) => void;
  setWalletDialog: (key: string, open: boolean) => void;
  setOverlay: (o: AssistantOverlay) => void;
  clearOverlay: (marketId: string) => void;
}

export const useWorkspaceCtx = create<WorkspaceCtxState>()((set, get) => ({
  session: Math.random().toString(36).slice(2, 10), version: 1, pathname: "/", marketId: null, walletDialogs: {}, overlays: {},
  setRoute: (pathname, marketId) => { const s = get(); if (s.pathname === pathname && s.marketId === marketId) return; set({ pathname, marketId, version: s.version + 1 }); },
  setWalletDialog: (key, open) => { const cur = get().walletDialogs; if (!!cur[key] === open) return; set({ walletDialogs: { ...cur, [key]: open } }); },
  setOverlay: (o) => set({ overlays: { ...get().overlays, [o.marketId]: o } }),
  clearOverlay: (marketId) => { const { [marketId]: _drop, ...rest } = get().overlays; set({ overlays: rest }); },
}));

export const useWalletDialogOpen = () => useWorkspaceCtx((s) => Object.values(s.walletDialogs).some(Boolean));
