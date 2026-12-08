"use client";
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

export type BgMode = "mini" | "brief" | "deep";
/** Local views inside the assistant (not primary navigation). */
export const BG_UI_TABS = ["brief", "chat", "levels", "news", "onchain", "risk", "events"] as const;
export type BgUiTab = (typeof BG_UI_TABS)[number];
export const BG_UI_TAB_LABEL: Record<BgUiTab, string> = { brief: "Brief", chat: "Chat", levels: "Levels", news: "News", onchain: "On-chain", risk: "Risk", events: "Events" };

export interface ChatEvidence { provider: string; endpoint: string; at: string | null; url?: string }
export interface ChatButton { label: string; action: Record<string, unknown> & { type: string }; testId?: string }
export interface ChatMsg {
  id: string; role: "user" | "assistant"; text: string; at: number;
  /** Topic the message was about (asset symbol / page) so older answers are labeled, never shown as current. */
  topic: string; contextVersion: number;
  /** `${session}:${version}` of the view the message belongs to. */
  ctxKey?: string;
  lines?: { text: string; source?: ChatEvidence }[];
  table?: { head: string[]; rows: string[][] };
  notes?: string[]; method?: string; caveats?: string[]; buttons?: ChatButton[]; chips?: string[];
  status?: "SUPPORTED" | "PARTIAL" | "AMBIGUOUS" | "UNSUPPORTED";
  /** Contains wallet/portfolio details: dropped when the connected account changes. */
  private?: boolean;
  /** Intent kinds answered (assistant messages), used only to read a bare "and on 4h?" follow-up. */
  kinds?: string[];
}

interface BgState {
  mode: BgMode;
  pinned: boolean;
  autoOpen: boolean;
  tab: BgUiTab;
  width: number;
  /** Proactive bubble muted (chat still works). */
  muted: boolean;
  /** Close = logo only: bubble hidden until the next meaningful insight for a new context. */
  bubbleClosed: boolean;
  assetId: string;
  autoOpenedFor: string | null;
  dismissed: string[];
  seen: Record<string, number>;
  chat: ChatMsg[];
  chatAccount: string | null;
  /** Personal feed: publishers muted by the user, and verified assets explicitly researched in chat (most recent first). Local only. */
  feedMuted: string[];
  feedRecent: string[];
  /** Order size the user typed in the trade ticket (not persisted). Used only for the liquidity warning. */
  ticket: { assetId: string; notionalUsd: number } | null;
  set: (p: Partial<BgState>) => void;
  dismiss: (key: string) => void;
  markSeen: (id: string, at: number) => void;
  push: (m: ChatMsg) => void;
  clearChat: () => void;
}

export const BG_WIDTH = { min: 320, def: 400, max: 480 } as const;

export const useBabyGecko = create<BgState>()(
  persist(
    (set, get) => ({
      mode: "mini", pinned: false, autoOpen: true, tab: "brief", width: BG_WIDTH.def, muted: false, bubbleClosed: false, assetId: "sol", autoOpenedFor: null,
      dismissed: [], seen: {}, chat: [], chatAccount: null, ticket: null, feedMuted: [], feedRecent: [],
      set: (p) => set(p),
      dismiss: (k) => set({ dismissed: [k, ...get().dismissed.filter((x) => x !== k)].slice(0, 200) }),
      markSeen: (id, at) => set({ seen: Object.fromEntries(Object.entries({ ...get().seen, [id]: at }).slice(-100)) }),
      push: (m) => set({ chat: [...get().chat, m].slice(-60) }),
      clearChat: () => set({ chat: [] }),
    }),
    {
      name: "axior:babygecko:v1",
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ mode: s.mode, pinned: s.pinned, autoOpen: s.autoOpen, tab: s.tab, width: s.width, muted: s.muted, assetId: s.assetId, autoOpenedFor: s.autoOpenedFor, dismissed: s.dismissed, seen: s.seen, chat: s.chat, chatAccount: s.chatAccount, feedMuted: s.feedMuted, feedRecent: s.feedRecent }),
    },
  ),
);
