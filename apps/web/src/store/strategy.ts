"use client";
import { create } from "zustand";
import type { Explanation } from "@axior/strategy";

/** The Strategy Lab's latest backtest explanation, kept in memory for BabyGecko ("explain this backtest"). Not persisted. */
export interface LastBacktest { name: string; period: { from: string; to: string }; explanation: Explanation; at: number }
export const useLastBacktest = create<{ last: LastBacktest | null; set: (l: LastBacktest | null) => void }>()((set) => ({ last: null, set: (last) => set({ last }) }));
