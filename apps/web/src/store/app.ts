"use client";
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { createDemoAccount, resetDemoAccount, type DemoAccount } from "@axior/paper-trading";

export type Mode = "demo" | "live";

/** A settled execution receipt. classification separates FORK (local Surfpool) from MAINNET_SETTLED. */
export interface StoredReceipt {
  classification: "FORK" | "MAINNET_SETTLED";
  cluster: string;
  signature: string;
  slot: number;
  inputSymbol: string;
  outputSymbol: string;
  inputDecimals: number;
  outputDecimals: number;
  quotedOutAtomic: string;
  minimumOutAtomic: string;
  actualInAtomic: string;
  actualOutAtomic: string;
  shortfallBps: string;
  minimumRespected: boolean;
  feeLamports: string;
  computeUnitsConsumed: number | null;
  wallet: string;
  messageHash: string;
  reconciledAt: number;
}
/** A settled lending operation on the local fork (classification FORK); wallet deltas come from the confirmed tx. */
export interface LendingReceipt {
  classification: "FORK" | "MAINNET_SETTLED";
  cluster: string;
  signature: string;
  slot: number;
  description: string;
  vaultId: number | null;
  nftId: number | null;
  feeLamports: string;
  lamportsDelta: string;
  tokenDeltas: { mint: string; delta: string }[];
  wallet: string;
  messageHash: string;
  settledAt: number;
}
export type Theme = "dark" | "light";
export type Density = "comfortable" | "compact";

export interface Workspace {
  watchlistOpen: boolean;
  bottomOpen: boolean;
  intelOpen: boolean;
  chartType: "candles" | "line";
  days: 1 | 7 | 30 | 90 | 365;
  /** Hourly candles (7D range) from CoinGecko hourly OHLC instead of CoinGecko auto-granularity. */
  hourly?: boolean;
  indicators: { sma20: boolean; ema50: boolean; bb: boolean; rsi: boolean; macd?: boolean };
}

export const DEFAULT_WORKSPACE: Workspace = {
  watchlistOpen: true,
  bottomOpen: true,
  intelOpen: false,
  chartType: "candles",
  days: 1,
  indicators: { sma20: true, ema50: false, bb: false, rsi: false },
};

interface AppState {
  mode: Mode;
  theme: Theme;
  density: Density;
  railCollapsed: boolean;
  watchlist: string[];
  workspace: Workspace;
  demo: DemoAccount | null;
  paletteOpen: boolean;
  receipts: StoredReceipt[];
  addReceipt: (r: StoredReceipt) => void;
  lendingReceipts: LendingReceipt[];
  addLendingReceipt: (r: LendingReceipt) => void;
  setMode: (m: Mode) => void;
  setTheme: (t: Theme) => void;
  setDensity: (d: Density) => void;
  toggleRail: () => void;
  toggleWatch: (assetKey: string) => void;
  setWorkspace: (p: Partial<Workspace>) => void;
  resetWorkspace: () => void;
  ensureDemo: (balance?: string) => DemoAccount;
  resetDemo: (balance: string) => void;
  updateDemo: (fn: (a: DemoAccount) => DemoAccount) => void;
  setPaletteOpen: (o: boolean) => void;
}

export const useApp = create<AppState>()(
  persist(
    (set, get) => ({
      mode: "demo",
      theme: "dark",
      density: "comfortable",
      railCollapsed: false,
      watchlist: ["solana", "jupiter-exchange-solana", "nvidia-xstock", "bonk"],
      workspace: DEFAULT_WORKSPACE,
      demo: null,
      paletteOpen: false,
      receipts: [],
      lendingReceipts: [],
      addLendingReceipt: (r) => set({ lendingReceipts: [r, ...get().lendingReceipts.filter((x) => x.signature !== r.signature)].slice(0, 200) }),
      addReceipt: (r) => set({ receipts: [r, ...get().receipts.filter((x) => x.signature !== r.signature)].slice(0, 200) }),
      setMode: (mode) => set({ mode }),
      setTheme: (theme) => set({ theme }),
      setDensity: (density) => set({ density }),
      toggleRail: () => set({ railCollapsed: !get().railCollapsed }),
      toggleWatch: (k) => set({ watchlist: get().watchlist.includes(k) ? get().watchlist.filter((x) => x !== k) : [...get().watchlist, k] }),
      setWorkspace: (p) => set({ workspace: { ...get().workspace, ...p } }),
      resetWorkspace: () => set({ workspace: DEFAULT_WORKSPACE }),
      ensureDemo: (balance = "10000") => {
        const cur = get().demo;
        if (cur) return cur;
        const a = createDemoAccount(`demo_${Date.now().toString(36)}`, balance, Date.now());
        set({ demo: a });
        return a;
      },
      resetDemo: (balance) => {
        const cur = get().demo;
        set({ demo: cur ? resetDemoAccount(cur, balance, Date.now()) : createDemoAccount(`demo_${Date.now().toString(36)}`, balance, Date.now()) });
      },
      updateDemo: (fn) => {
        const cur = get().ensureDemo();
        set({ demo: fn(cur) }); // fn throws on invalid operations; state unchanged in that case
      },
      setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
    }),
    {
      name: "axior:v1",
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ mode: s.mode, theme: s.theme, density: s.density, railCollapsed: s.railCollapsed, watchlist: s.watchlist, workspace: s.workspace, demo: s.demo, receipts: s.receipts, lendingReceipts: s.lendingReceipts }),
    },
  ),
);
