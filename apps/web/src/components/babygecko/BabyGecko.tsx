"use client";
import Link from "next/link";
import { createPortal } from "react-dom";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { ArrowUpRight, ChevronDown, Maximize2, Minimize2, Minus, Settings2, X } from "lucide-react";
import { BG_PROFILE_LABEL, detectAlerts, type BgAlert } from "@axior/intelligence/babygecko";
import { chartIntervalFor, PAGE_LABEL, pageOf, pickInsight, suggestionsFor, LEVELS_TIMEFRAME, type Insight, type PageKind } from "@axior/babygecko";
import { futuresContract, type PerpSnapshot } from "../futures/contracts";
import { borrowRate } from "../futures/paper";
import { useNow, useTradablePrices } from "@/lib/hooks";
import { fmtPct } from "@/lib/format";
import type { FundingRow, MarketRow } from "@/lib/types";
import type { EarnMarket } from "@axior/lending";
import { api } from "@/lib/api";
import { useApp } from "@/store/app";
import { BG_UI_TABS, BG_UI_TAB_LABEL, BG_WIDTH, useBabyGecko, type BgMode, type BgUiTab } from "@/store/babygecko";
import { useWalletDialogOpen, useWorkspaceCtx } from "@/store/workspace";
import { FindingCard } from "@/components/intel/FindingCard";
import { GeckoMark } from "./GeckoMark";
import { Price } from "./format";
import { API_TAB, ASSETS, useActiveChart, PROVIDER, rwaQuery, rwaStatements, tabQuery, when, type BgData } from "./data";
import { AlertStatusList, BriefTab, EventsTab, LevelsTab, NewsTab, SectionList } from "./sections";
import { useAlerts } from "@/store/alerts";
import { DiscoverySlot } from "./DiscoveryBrief";
import { ProBrief } from "./ProBrief";
import { fromBrief } from "./market-read";
import { ChatTab } from "./ChatTab";
import { useDispatch } from "./dispatch";
import { BG_GLOSSARY } from "./glossary";

/** Ticker in the URL (/trade/{id}, /intelligence/asset/{id}); null on pages without one. */
export function routeAsset(pathname: string): string | null {
  const m = pathname.match(/^\/(?:trade|intelligence\/asset)\/([a-z0-9-]+)/);
  return m && ASSETS.some((a) => a.id === m[1]) ? m[1]! : null;
}
function useMedia(q: string) {
  const [ok, setOk] = useState(false);
  useEffect(() => { const mq = window.matchMedia(q); const f = () => setOk(mq.matches); f(); mq.addEventListener("change", f); return () => mq.removeEventListener("change", f); }, [q]);
  return ok;
}
function useRwaExtras(assetId: string, enabled: boolean) {
  const q = useQuery({ ...rwaQuery, enabled });
  return useMemo(() => (enabled ? rwaStatements(q.data?.data, assetId) : { statements: [], events: [], sessionOpen: null }), [q.data, assetId, enabled]);
}

/** Keeps the typed workspace context in sync with the router (real navigation events only). */
export function WorkspaceContextSync() {
  const pathname = usePathname() ?? "/";
  const { publicKey } = useWallet();
  const addr = publicKey?.toBase58() ?? null;
  useEffect(() => { useWorkspaceCtx.getState().setRoute(pathname, pathname.startsWith("/trade/") ? routeAsset(pathname) : pathname.startsWith("/intelligence/asset/") ? routeAsset(pathname) : null); }, [pathname]);
  // Account change invalidates private chat context (portfolio / wallet answers).
  useEffect(() => {
    const s = useBabyGecko.getState();
    if (s.chatAccount !== addr) s.set({ chatAccount: addr, chat: s.chat.filter((m) => !m.private) });
  }, [addr]);
  return null;
}

/** BabyGecko: AXIOR's context-aware market intelligence assistant. Read-only; it never signs, sends or blocks a trade. */
export function BabyGecko() {
  const pathname = usePathname() ?? "/";
  const st = useBabyGecko();
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const desktop = useMedia("(min-width: 1024px)");
  const wide = useMedia("(min-width: 1280px)");
  const xl = useMedia("(min-width: 1440px)");
  const walletOpen = useWalletDialogOpen();
  const routed = routeAsset(pathname);
  const discovery = /^\/research\/(coin|solana)\/[^/]+/.test(pathname);
  const assetId = routed ?? st.assetId;
  const page = pageOf(pathname);

  useEffect(() => { if (hydrated && routed && routed !== useBabyGecko.getState().assetId) useBabyGecko.getState().set({ assetId: routed }); }, [hydrated, routed, discovery]);
  // New context: the bubble may show again (close = logo only applies to the context it was closed in).
  useEffect(() => { if (hydrated) useBabyGecko.getState().set({ bubbleClosed: false }); }, [hydrated, pathname]);
  // Unpinned: leaving a ticker page folds the panel back to the launcher.
  useEffect(() => { if (hydrated && !routed && !discovery && !useBabyGecko.getState().pinned && useBabyGecko.getState().mode !== "mini") useBabyGecko.getState().set({ mode: "mini" }); }, [hydrated, routed]);

  // Give the chart and prices the first requests. A closed, muted assistant needs no brief.
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    setIdle(false);
    const timer = setTimeout(() => setIdle(true), 2400);
    return () => clearTimeout(timer);
  }, [assetId, pathname]);
  const wantBrief = st.mode !== "mini" || (desktop && idle && !!routed && !st.muted && !st.bubbleClosed);
  const brief = useQuery(tabQuery(assetId, "brief", hydrated && wantBrief && !discovery));
  const alerts = useAlertsFor(assetId, discovery ? undefined : brief.data?.data);
  if (!hydrated) return null;
  const mode = st.mode;
  const setView = (m: BgMode) => st.set({ mode: m });
  // Wallet dialogs and pending wallet approvals have precedence: the assistant steps aside.
  if (walletOpen) return null;

  if (mode === "mini") return <Launcher page={page} assetId={assetId} routed={!!routed} data={discovery ? undefined : brief.data?.data} alerts={alerts} busy={brief.isFetching} onOpen={() => st.set({mode:"brief", ...(routed || discovery ? {tab:"brief"} : {})})} mobile={!desktop} />;
  if (desktop) {
    const docked = wide && (mode === "brief" || xl);
    const width = mode === "deep" ? Math.max(st.width, 460) : st.width;
    return (
      <aside aria-label="BabyGecko" data-testid="babygecko" data-mode={mode} style={{ width }}
        className={`gecko-panel flex min-h-0 shrink-0 flex-col border-l border-line bg-surface ${docked ? "relative" : "fixed bottom-0 right-0 top-[60px] z-40 shadow-2xl"}`}
        data-docked={docked ? "true" : "false"}>
        <ResizeHandle />
        {discovery ? <DiscoverySlot /> : <Panel assetId={assetId} routed={!!routed} page={page} mode={mode} setView={setView} alerts={alerts} />}
      </aside>
    );
  }
  return <MobileSheet mode={mode} setView={setView}>{discovery ? <DiscoverySlot /> : <Panel assetId={assetId} routed={!!routed} page={page} mode={mode} setView={setView} alerts={alerts} mobile />}</MobileSheet>;
}

function MobileSheet({ mode, setView, children }: { mode: BgMode; setView: (m: BgMode) => void; children: ReactNode }) {
  const start = useRef<number | null>(null);
  const [dy, setDy] = useState(0);
  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 lg:hidden" onClick={() => setView("mini")}>
      <div role="dialog" aria-modal="true" aria-label="BabyGecko" data-testid="babygecko" data-mode={mode} onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Escape") setView("mini"); }}
        style={{ transform: dy > 0 ? `translateY(${dy}px)` : undefined, paddingBottom: "env(safe-area-inset-bottom)" }}
        className={`flex flex-col rounded-t-xl border-t border-line bg-surface ${mode === "deep" ? "h-[92dvh]" : "h-[70dvh]"}`}>
        <div className="flex cursor-grab touch-none justify-center py-1.5" aria-label="Drag to resize or close" data-testid="babygecko-handle"
          onPointerDown={(e) => { start.current = e.clientY; (e.target as HTMLElement).setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { if (start.current != null) setDy(e.clientY - start.current); }}
          onPointerUp={(e) => { const d = start.current != null ? e.clientY - start.current : 0; start.current = null; setDy(0); if (d > 90) setView(mode === "deep" ? "brief" : "mini"); else if (d < -60) setView("deep"); }}>
          <span className="h-1 w-10 rounded-full bg-line-strong" aria-hidden />
        </div>
        {children}
      </div>
    </div>
  );
}

function ResizeHandle() {
  const set = useBabyGecko((s) => s.set);
  const width = useBabyGecko((s) => s.width);
  const drag = useRef<{ x: number; w: number } | null>(null);
  const clamp = (w: number) => Math.round(Math.min(BG_WIDTH.max, Math.max(BG_WIDTH.min, w)));
  return (
    <div role="separator" aria-orientation="vertical" aria-label="Resize BabyGecko" aria-valuemin={BG_WIDTH.min} aria-valuemax={BG_WIDTH.max} aria-valuenow={width} tabIndex={0}
      data-testid="babygecko-resize"
      onKeyDown={(e) => { if (e.key === "ArrowLeft") set({ width: clamp(width + 16) }); if (e.key === "ArrowRight") set({ width: clamp(width - 16) }); }}
      onPointerDown={(e) => { drag.current = { x: e.clientX, w: width }; (e.target as HTMLElement).setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { if (drag.current) set({ width: clamp(drag.current.w + (drag.current.x - e.clientX)) }); }}
      onPointerUp={() => { drag.current = null; }}
      className="absolute inset-y-0 left-0 z-10 w-1.5 -translate-x-1/2 cursor-col-resize hover:bg-brand/40 focus:bg-brand/50 focus:outline-none" />
  );
}

function useAlertsFor(assetId: string, d: BgData | undefined): BgAlert[] {
  const dismissed = useBabyGecko((s) => s.dismissed);
  const ticket = useBabyGecko((s) => s.ticket);
  const rwa = useRwaExtras(assetId, d?.profile === "tokenized_equity");
  return useMemo(() => {
    if (!d) return [];
    const ev = rwa.events.length ? detectAlerts({ subject: assetId, symbol: d.asset.symbol, now: Date.now(), events: rwa.events }) : [];
    const liq = d.findings.find((f) => f.kind === "liquidity.dex");
    const reserve = (liq?.value as { totalReserveUsd?: number } | null)?.totalReserveUsd ?? null;
    const client = ticket && ticket.assetId === assetId && reserve
      ? detectAlerts({ subject: assetId, symbol: d.asset.symbol, now: Date.now(), trade: { notionalUsd: ticket.notionalUsd, poolReserveUsd: reserve, poolEndpoint: liq!.sources[0]?.endpoint ?? "token pools", poolFetchedAt: liq!.sources[0]?.fetchedAt ?? null } })
      : [];
    return [...client, ...ev, ...d.alerts].filter((a) => !dismissed.includes(a.key));
  }, [d, dismissed, ticket, assetId, rwa.events]);
}

/** One material, page-aware observation for the collapsed bubble, built only from sourced data. Null = logo only. */
/** Same hourly-compounding APY→APR conversion as @axior/lending (inlined: BabyGecko must not import lending/tx modules). */
const apyToApr = (apy: number) => 8760 * (Math.pow(1 + apy, 1 / 8760) - 1);

function useInsight(page: PageKind, assetId: string, routed: boolean, d: BgData | undefined, alerts: BgAlert[]): (Insight & { source: string }) | null {
  const demo = useApp((s) => s.demo);
  const mode = useApp((s) => s.mode);
  const prices = useTradablePrices();
  const markets = useQuery({ queryKey: ["markets", "solana", 1], queryFn: () => api<MarketRow[]>("/api/v1/markets?view=solana"), staleTime: 120_000, enabled: page === "markets" });
  const rwa = useQuery({ ...rwaQuery, enabled: page === "rwa" });
  const funding = useQuery({ queryKey: ["funding"], queryFn: () => api<FundingRow[]>("/api/v1/funding"), staleTime: 120_000, enabled: page === "funding" });
  const lending = useQuery({ queryKey: ["lending-markets"], queryFn: () => api<{ earn: EarnMarket[] }>("/api/v1/lending/markets"), staleTime: 60_000, enabled: page === "earn" });
  return useMemo(() => {
    const now = Date.now();
    if ((page === "trade" || page === "research") && routed && d) {
      const al = alerts[0];
      if (al) return { id: `alert:${al.key}`, page, assetId, priority: al.severity === "warning" ? "high" : "normal", text: `${al.title}. ${al.detail}`, at: now, source: `${PROVIDER[al.source.provider] ?? al.source.provider} · ${when(al.source.at)}` };
      const lv = d.statements.find((s) => s.kind === "technicals.levels" && /^Nearest/.test(s.text)) ?? d.statements.find((s) => s.kind === "technicals.daily" && s.text.startsWith("Trend"));
      if (lv) return { id: `obs:${assetId}:${lv.kind}`, page, assetId, priority: "low", text: lv.text, at: now, source: `${PROVIDER[lv.source.provider] ?? lv.source.provider} · ${when(lv.source.at)}` };
      return null;
    }
    if (page === "home") { const g = BG_GLOSSARY[Math.floor(now / 86_400_000) % BG_GLOSSARY.length]!; return { id: `glossary:${g.term}`, page, assetId: null, priority: "low", text: `Did you know? ${g.text}`, at: now, source: "AXIOR glossary (internally reviewed)" }; }
    if (page === "markets" && markets.data) {
      const rows = markets.data.data.filter((r) => (r.volume24h ?? 0) >= 10_000_000 && r.change24h != null);
      const top = rows.sort((a, b) => Math.abs(b.change24h!) - Math.abs(a.change24h!))[0];
      if (top) return { id: `mover:${top.id}:${Math.round(top.change24h!)}`, page, assetId: null, priority: "low", text: `Largest 24h move among top Solana-ecosystem coins with ≥ $10M volume: ${top.symbol} ${fmtPct(top.change24h!)}.`, at: now, source: `CoinGecko /coins/markets · ${when(markets.data.meta.fetchedAt)}` };
    }
    if (page === "portfolio" && mode === "demo" && demo && prices.data) {
      let cur = 0, prev = 0, n = 0, complete = true;
      for (const [aid, h] of Object.entries(demo.spot)) {
        const q = Number(h.quantity); if (!(q > 0)) continue;
        const a = ASSETS.find((x) => x.id === aid); const p = a?.coingeckoId ? prices.data.data[a.coingeckoId] : undefined;
        if (p?.usd == null || p.change24h == null) { complete = false; continue; }
        cur += q * p.usd; prev += (q * p.usd) / (1 + p.change24h / 100); n++;
      }
      if (n && complete && prev > 0) return { id: `pf24:${Math.round(cur)}`, page, assetId: null, priority: "low", text: `Demo holdings moved ${fmtPct(((cur - prev) / prev) * 100)} over 24h (estimated from CoinGecko 24h price change; excludes cash and perps).`, at: now, source: `CoinGecko /simple/price · ${when(prices.data.meta.fetchedAt)}` };
      return null;
    }
    if (page === "rwa" && rwa.data) {
      const x = rwa.data.data.assets.find((r) => r.reference.sessionOpen != null);
      if (x) return { id: `rwa-session:${x.reference.sessionOpen ? "open" : "closed"}`, page, assetId: null, priority: "low", text: x.reference.sessionOpen ? "US equity regular session is open: xStock premiums vs Pyth reference are live." : "US equity market is closed: xStocks keep trading on-chain and can drift from the underlying until the next open.", at: now, source: `AXIOR session clock · Pyth · ${when(rwa.data.data.fetchedAt)}` };
    }
    if (page === "funding" && funding.data) {
      const sol = funding.data.data.filter((r) => r.underlying === "SOL" && r.direction && (r.volume24hUsd ?? 0) >= 1_000_000);
      if (sol.length >= 3) {
        const longs = sol.filter((r) => r.direction === "LONGS_PAY_SHORTS").length, shorts = sol.filter((r) => r.direction === "SHORTS_PAY_LONGS").length;
        return { id: `funding-sol:${longs}:${shorts}`, page, assetId: null, priority: "low", text: `SOL perpetuals on ${sol.length} venues with ≥ $1M 24h volume: longs pay shorts on ${longs}, shorts pay longs on ${shorts}. Rates are per funding period (not annualized).`, at: now, source: `CoinGecko /derivatives · ${when(funding.data.meta.fetchedAt)}` };
      }
    }
    if (page === "earn" && lending.data) {
      // Normalize APY (Kamino) to APR like the Earn page does, so venues are compared on one basis.
      const usdc = lending.data.data.earn.filter((m) => m.asset.symbol === "USDC" && m.totalRate != null && Number.isFinite(m.totalRate)).map((m) => ({ m, apr: m.rateKind === "APY" ? apyToApr(m.totalRate!) : m.totalRate! }));
      if (usdc.length >= 2) {
        const { m: top, apr } = [...usdc].sort((a, b) => b.apr - a.apr)[0]!;
        const venue = top.venue === "kamino" ? "Kamino" : "Jupiter Lend";
        return { id: `earn-usdc:${top.id}`, page, assetId: null, priority: "low", text: `Highest USDC supply rate across ${usdc.length} venue markets: ${(apr * 100).toFixed(2)}% APR${top.rateKind === "APY" ? " (from APY)" : ""} on ${venue}${top.rewardsRate ? ", including rewards" : ""}. Variable, not a guarantee.`, at: now, source: `${venue} public API · ${when(top.fetchedAt)}` };
      }
    }
    return null;
  }, [page, routed, d, alerts, assetId, markets.data, demo, mode, prices.data, rwa.data, funding.data, lending.data]);
}

function Launcher({ page, assetId, routed, data, alerts, busy, onOpen, mobile }: { page: PageKind; assetId: string; routed: boolean; data?: BgData; alerts: BgAlert[]; busy: boolean; onOpen: () => void; mobile: boolean }) {
  const st = useBabyGecko();
  const cand = useInsight(page, assetId, routed, data, alerts);
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    if (mobile || !cand || st.muted || st.bubbleClosed) return;
    if (shown === cand.id) return;
    const pick = pickInsight([cand], st.seen, st.dismissed, Date.now());
    if (pick) { setShown(pick.id); st.markSeen(pick.id, Date.now()); }
  }, [cand, st, shown, mobile]);
  const show = !mobile && cand && shown === cand.id && !st.muted && !st.bubbleClosed && !st.dismissed.includes(cand.id) ? cand : null;
  const a = ASSETS.find((x) => x.id === assetId);
  // Render in the header on touch screens so the launcher never covers a ticket.
  const slot = mobile ? document.getElementById("gecko-mobile-slot") : null;
  const launcher = (
    <div className={slot ? "flex" : "pointer-events-none fixed bottom-4 right-4 z-40 flex items-end gap-2"} data-testid="babygecko-launcher">
      {show && (
        <div role="status" aria-live="polite" data-testid="babygecko-bubble" data-insight={show.id}
          className="pointer-events-auto flex max-w-[calc(100vw-88px)] items-start gap-1 rounded-xl border border-line bg-surface/95 py-1.5 pl-2.5 pr-1 text-[12px] shadow-lg backdrop-blur sm:w-[260px]">
          <button onClick={onOpen} className="min-w-0 flex-1 text-left" aria-label="Open BabyGecko with this insight">
            <span className="line-clamp-2 text-fg-2">{show.text}</span>
            <span className="block truncate text-[10px] text-fg-3">{show.source}</span>
          </button>
          <button onClick={() => st.dismiss(show.id)} aria-label="Dismiss insight" data-testid="babygecko-bubble-dismiss" className="rounded p-0.5 text-fg-3 hover:text-fg"><X size={12} /></button>
        </div>
      )}
      <button onClick={onOpen} data-testid="babygecko-mini" aria-label={`Open BabyGecko${a && routed ? ` for ${a.symbol}` : ""}${alerts.length ? `, ${alerts.length} alert${alerts.length === 1 ? "" : "s"}` : ""}`} title="BabyGecko · Your financial companion"
        className={`pointer-events-auto relative grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-line bg-surface shadow-lg hover:border-brand lg:h-[52px] lg:w-[52px]`}>
        <span className={`absolute inset-0 rounded-2xl ring-2 ring-brand/0 ${busy ? "animate-pulse ring-brand/50 motion-reduce:animate-none" : ""}`} aria-hidden />
        <GeckoMark size={44} />
        {alerts.length > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-brand px-1.5 text-[10px] font-semibold text-white">{alerts.length}</span>}
        {busy && <span className="sr-only" role="status">BabyGecko is loading data</span>}
      </button>
    </div>
  );
  return slot ? createPortal(launcher, slot) : launcher;
}

function IconBtn({ label, onClick, children, pressed, testId }: { label: string; onClick: () => void; children: ReactNode; pressed?: boolean; testId?: string }) {
  return <button onClick={onClick} aria-label={label} title={label} aria-pressed={pressed} data-testid={testId} className={`rounded p-1 hover:bg-hover hover:text-fg ${pressed ? "text-brand-fg" : "text-fg-3"}`}>{children}</button>;
}

/** A futures contract and the spot research selector have distinct universes. */
function FuturesCarry() {
  const contract = futuresContract(useSearchParams().get("market"));
  const now = useNow(5_000);
  const { data } = useQuery({
    queryKey: ["perps-markets"],
    queryFn: () => api<PerpSnapshot>("/api/v1/perps/markets"),
    staleTime: 60_000,
  });
  const snapshot = data?.data;
  const market = snapshot && Math.abs(now - snapshot.fetchedAt) <= 120_000
    ? snapshot.markets.find((m) => m.asset === contract.symbol) : undefined;
  const cost = (side: "LONG" | "SHORT") => {
    const rate = borrowRate(market, side);
    return rate ? "$" + rate.mul("1000").toNumber().toFixed(4) : "unavailable";
  };
  return (
    <section className="border-b border-line bg-brand-soft px-3 py-2 text-[12px] text-fg-2">
      <strong className="text-fg">{contract.symbol}-PERP · hourly borrow</strong>
      <p>{market ? `For $1,000 of exposure, current rates imply ${cost("LONG")} long or ${cost("SHORT")} short per hour. Rates vary.` : "Waiting for fresh Jupiter rates."}</p>
      {market && <span className="text-[10px] text-fg-3">Jupiter Perps · {when(snapshot?.fetchedAt)}</span>}
    </section>
  );
}

function Panel({ assetId, routed, page, mode, setView, alerts, mobile }: { assetId: string; routed: boolean; page: PageKind; mode: BgMode; setView: (m: BgMode) => void; alerts: BgAlert[]; mobile?: boolean }) {
  const st = useBabyGecko();
  const tab = st.tab;
  const deep = mode === "deep";
  const apiTabs = ["levels", "news", "onchain", "events"] as const;
  // The parent starts the brief. Wait for its daily history before requesting secondary feeds.
  const primary = useQuery({ ...tabQuery(assetId,"brief"), refetchInterval: query =>
    query.state.data?.data.findings.some(f => f.kind === "technicals.levels" && ["TEMPORARY_UNAVAILABLE","STALE","BUDGET_DEFERRED"].includes(f.availability))
      ? 65000 : 300000 });
  const queries = useQueries({ queries: apiTabs.map((t) => tabQuery(assetId, t, t === API_TAB[tab] ||
    (!primary.isPending && ((tab === "brief" && t === "onchain") || (deep && tab !== "brief"))))) });
  const byTab = Object.fromEntries(apiTabs.map((t, i) => [t, queries[i]!])) as Record<(typeof apiTabs)[number], (typeof queries)[number]>;
  const selected = API_TAB[tab];
  const cur = selected === "brief" ? primary : byTab[selected];
  const brief = primary.data?.data;
  const d = cur.data?.data;
  const a = ASSETS.find((x) => x.id === assetId);
  const rwa = useRwaExtras(assetId, brief?.profile === "tokenized_equity");
  const current = useActiveChart(s => s.current?.assetId === assetId ? s.current : null);
  const days = useApp((s) => s.workspace.days);
  const hourly = useApp((s) => !!s.workspace.hourly);
  const [settings, setSettings] = useState(false);
  const overlay = useWorkspaceCtx((s) => s.overlays[assetId]);
  const dispatch = useDispatch();
  const watching = useAlerts(s => !!s.levelWatches[assetId + ":" + LEVELS_TIMEFRAME]);
  const [actionError,setActionError] = useState("");
  useEffect(()=>setActionError(""),[assetId,tab]);
  const version = useWorkspaceCtx((s) => s.version);
  const status = cur.isFetching && !d ? `Loading ${API_TAB[tab]} data` : cur.error ? ((cur.error as { status?: number }).status === 429 ? "Rate-limited" : "Data unavailable") : d ? (d.findings.some((f) => f.availability === "STALE") ? "Ready · some data stale" : d.findings.some((f) => !["AVAILABLE", "PARTIAL", "STALE", "NOT_APPLICABLE"].includes(f.availability)) ? "Ready · partial data" : "Ready") : "Idle";
  const futures = usePathname() === "/futures";
  const chip = futures ? "Futures · Spot research" : routed && a ? `${a.symbol} / USDC${page === "trade" ? ` · ${current?.timeframe ?? chartIntervalFor(days, hourly)}` : ""}` : a ? `${PAGE_LABEL[page]} · following ${a.symbol}` : PAGE_LABEL[page];
  return (
    <>
      <header className="gecko-header flex items-center gap-2 border-b border-line px-3 py-3">
        <GeckoMark size={42} className="mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="mb-1 text-[16px] font-semibold leading-tight tracking-tight text-fg">BabyGecko</p>
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-tight text-fg-3">
            <span className="max-w-full truncate rounded bg-raised px-1 py-px text-fg-2" data-testid="babygecko-context">{chip}</span>
            <span role="status" aria-live="polite" data-testid="babygecko-status" className={status === "Ready" ? "text-pos" : status.startsWith("Ready") ? "text-warn" : status === "Idle" ? "" : status.startsWith("Loading") ? "text-fg-2" : "text-warn"}>{status}</span>
          </p>
          <p className="sr-only">Your market intelligence assistant</p>
        </div>
        <div className="relative">
          <IconBtn label="BabyGecko settings" onClick={() => setSettings(!settings)} pressed={settings} testId="babygecko-settings"><Settings2 size={14} /></IconBtn>
          {settings && (
            <div className="absolute right-0 top-7 z-20 w-60 space-y-2 rounded-lg border border-line bg-surface p-2.5 text-[12px] shadow-xl" data-testid="babygecko-settings-menu">
              <label className="flex cursor-pointer items-center gap-2 text-fg-2"><input type="checkbox" checked={!st.muted} onChange={(e) => st.set({ muted: !e.target.checked })} data-testid="babygecko-proactive" className="accent-[var(--brand)]" />Show proactive insights</label>
              <label className="flex cursor-pointer items-center gap-2 text-fg-2"><input type="checkbox" checked={st.pinned} onChange={(e) => st.set({ pinned: e.target.checked })} data-testid="babygecko-pin" className="accent-[var(--brand)]" />Keep open across pages</label>
              <button onClick={() => { st.clearChat(); setSettings(false); }} data-testid="babygecko-clear-history" className="w-full rounded border border-line px-2 py-1 text-left text-fg-2 hover:bg-hover">Clear chat history</button>
              <p className="text-[10px] text-fg-3">Chat stays in this browser. Nothing is sent to an AI model.</p>
            </div>
          )}
        </div>
        {deep
          ? <IconBtn label="Standard width" onClick={() => setView("brief")} testId="babygecko-brief-mode"><Minimize2 size={14} /></IconBtn>
          : <IconBtn label="Deep research" onClick={() => setView("deep")} testId="babygecko-expand"><Maximize2 size={14} /></IconBtn>}
        <IconBtn label="Minimize BabyGecko" onClick={() => setView("mini")} testId="babygecko-minimize">{mobile ? <ChevronDown size={15} /> : <Minus size={14} />}</IconBtn>
        <IconBtn label="Close BabyGecko" onClick={() => { st.set({ mode: "mini", bubbleClosed: true }); }} testId="babygecko-collapse"><X size={14} /></IconBtn>
      </header>
      {futures && <Suspense fallback={null}><FuturesCarry /></Suspense>}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-1.5 text-[11px]">
        {!routed && <span className="text-fg-3">Spot research</span>}
        {a?.icon && <img src={a.icon} alt="" width={16} height={16} className="rounded-full" />}
        {routed ? <span className="font-semibold text-fg" data-testid="babygecko-asset">{a?.symbol ?? assetId}</span> : (
          <select aria-label="Asset BabyGecko follows" value={assetId} onChange={(e) => st.set({ assetId: e.target.value })} data-testid="babygecko-asset-select" className="rounded border border-line bg-raised px-1 py-0.5 text-fg">
            {ASSETS.map((x) => <option key={x.id} value={x.id}>{x.symbol}</option>)}
          </select>
        )}
        <span className="truncate text-fg-3">{a?.name}</span>
        {brief && <span className="rounded bg-brand-soft px-1.5 py-px font-medium text-brand-fg" data-testid="babygecko-profile">{BG_PROFILE_LABEL[brief.profile]}</span>}
        {overlay && page === "trade" && routed && (
          <button onClick={() => dispatch({ type: "CLEAR_ASSISTANT_OVERLAYS", contextVersion: version })} data-testid="babygecko-hide-zones" className="ml-auto rounded border border-line px-1.5 py-px text-fg-2 hover:bg-hover">Hide zones</button>
        )}
      </div>
      {alerts.length > 0 && tab !== "chat" && (
        <ul className="space-y-1 border-b border-line px-3 py-2" data-testid="babygecko-alerts" aria-label="BabyGecko alerts">
          {alerts.slice(0, 2).map((al) => (
            <li key={al.key} data-alert={al.kind} className={`flex items-start gap-2 rounded-md border px-2 py-1.5 text-[11px] ${al.severity === "warning" ? "border-warn/40 bg-warn-soft" : "border-line bg-raised"}`}>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-fg">{al.title}</p>
                <p className="text-fg-2">{al.detail}</p>
                <p className="text-[10px] text-fg-3">{PROVIDER[al.source.provider] ?? al.source.provider} {al.source.endpoint} · {when(al.source.at)}{al.source.url && <> · <a href={al.source.url} target="_blank" rel="noopener noreferrer" className="text-brand-fg hover:underline">source</a></>}</p>
              </div>
              <button onClick={() => st.dismiss(al.key)} aria-label="Dismiss alert" className="rounded p-0.5 text-fg-3 hover:text-fg"><X size={12} /></button>
            </li>
          ))}
        </ul>
      )}
      <nav role="tablist" aria-label="BabyGecko views" className="flex gap-0.5 overflow-x-auto border-b border-line px-2">
        {BG_UI_TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => st.set({ tab: t })} data-testid={`babygecko-tab-${t}`}
            className={`whitespace-nowrap border-b-2 px-2 py-1.5 text-[12px] font-medium ${tab === t ? "border-brand text-fg" : "border-transparent text-fg-3 hover:text-fg-2"}`}>{BG_UI_TAB_LABEL[t]}</button>
        ))}
      </nav>
      {tab === "chat" ? <ChatTab page={page} assetId={routed ? assetId : null} suggestions={suggestionsFor(page, routed ? a?.symbol ?? null : null)} /> : (
        <div key={assetId + tab} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3 text-[12px]" data-testid="babygecko-body" data-tab={tab}>
          {cur.isLoading && <p className="text-fg-3" data-testid="babygecko-loading">Reading {BG_UI_TAB_LABEL[tab].toLowerCase()} data for {a?.symbol}…</p>}
          {cur.error && <p className="text-warn" data-testid="babygecko-error">Unavailable right now: {(cur.error as Error).message}. Try again when the source is available.</p>}
          {tab === "brief" && <ProBrief chart={routed && page==="trade" ? current : null} coin={a?.coingeckoId ?? null} read={d ? fromBrief(d) : undefined} extra={rwa.events}
            refresh={() => { void cur.refetch(); void byTab.onchain.refetch(); }} busy={cur.isFetching}
            actions={routed && <div className="space-y-1">
              <div className="flex flex-wrap gap-1.5">
                {page === "trade" && !overlay && <button className="rounded-md border border-brand/50 bg-brand-soft px-2 py-1 text-brand-fg" onClick={async () => {
                  const r = await dispatch({type:"DRAW_ZONES",marketId:assetId,timeframe:LEVELS_TIMEFRAME,evidenceId:"technicals.levels:"+assetId,contextVersion:version});
                  setActionError(r.ok ? "" : "Chart zones unavailable. Refresh and retry.");
                }}>Draw daily zones</button>}
                <button className="rounded-md border border-line px-2 py-1 hover:bg-hover" aria-pressed={watching} onClick={async()=>{
                  const r = await dispatch({type:"WATCH_LEVELS",marketId:assetId,timeframe:LEVELS_TIMEFRAME,on:!watching,contextVersion:version});
                  setActionError(r.ok ? "" : "Alerts unavailable for this market.");
                }}>{watching ? "Stop daily alerts" : "Set daily alerts"}</button>
              </div>
              {watching && <p className="text-[10px] text-fg-3">Monitoring daily zones while Axior is open.</p>}
              {actionError && <p className="text-warn">{actionError}</p>}
            </div>}>
            {d && <BriefTab d={d} rwa={rwa.statements} />}
            <details className="rounded-lg border border-line p-3">
              <summary className="cursor-pointer font-semibold text-fg">Large trades &amp; holders</summary>
              {byTab.onchain.data ? <SectionList d={byTab.onchain.data.data} sections={["smart_money","holders"]}/> :
                <p>{byTab.onchain.isPending ? "Checking on-chain activity…" : "On-chain activity unavailable."}</p>}
            </details>
            <button className="w-full rounded-md bg-brand-soft py-2 font-medium text-brand-fg hover:bg-brand/20" onClick={()=>st.set({tab:"chat"})}>Ask BabyGecko about {a?.symbol}</button>
          </ProBrief>}
          {d && tab === "levels" && (
            <>
              {page === "trade" && routed && d.profile !== "stablecoin" && (
                <div className="flex gap-1.5">
                  <button onClick={() => dispatch({ type: "DRAW_ZONES", marketId: assetId, timeframe: LEVELS_TIMEFRAME, evidenceId: `technicals.levels:${assetId}`, contextVersion: version })} data-testid="babygecko-draw-zones" className="rounded-md border border-brand/50 bg-brand-soft px-2 py-1 text-[11px] font-medium text-brand-fg hover:bg-brand/20">Draw zones on chart</button>
                  {overlay && <button onClick={() => dispatch({ type: "CLEAR_ASSISTANT_OVERLAYS", contextVersion: version })} className="rounded-md border border-line px-2 py-1 text-[11px] text-fg-2 hover:bg-hover">Hide zones</button>}
                </div>
              )}
              <LevelsTab d={d} />
            </>
          )}
          {d && tab === "news" && <NewsTab d={d} />}
          {d && tab === "onchain" && <SectionList d={d} sections={["smart_money", "holders"]} />}
          {d && tab === "risk" && <div data-testid="babygecko-risk"><SectionList d={d} sections={["security", "liquidity", "holders"]} /><p className="mt-2 text-[10px] text-fg-3">Observations from on-chain and CoinGecko data; not a safety rating.</p></div>}
          {d && tab === "events" && <EventsTab d={d} extra={rwa.events} sessionOpen={rwa.sessionOpen} />}
          {d && deep && (
            <>
              <details className="rounded-md border border-line" data-testid="babygecko-evidence">
                <summary className="cursor-pointer px-2 py-1.5 text-[11px] text-fg-3 hover:text-fg">Evidence: every finding behind this view ({d.findings.length})</summary>
                <div className="space-y-2 p-2">{d.findings.map((f) => <FindingCard key={f.id} f={f} />)}</div>
              </details>
              <AlertStatusList status={d.alertStatus} />
              <Link href={`/intelligence/asset/${assetId}`} className="inline-flex items-center gap-1 text-[11px] text-brand-fg hover:underline" data-testid="babygecko-research-link">Open the full research workspace<ArrowUpRight size={12} /></Link>
            </>
          )}
          {d && <p className="text-[10px] text-fg-3">Plain-English statements are generated by AXIOR&apos;s rules from computed data; each cites its source and time. Informational and read-only, not advice. Generated {when(d.generatedAt)}.</p>}
        </div>
      )}
      <footer className="border-t border-line px-3 py-1.5 text-[10px] text-fg-3" data-testid="babygecko-footer">
        <a href="https://www.coingecko.com/en/api/" target="_blank" rel="noreferrer" className="hover:underline">Powered by CoinGecko</a> &amp; AXIOR Intelligence{deep && <span className="block">Your edge in every market. · Market intelligence by AXIOR · Powered by CoinGecko data</span>}
      </footer>
    </>
  );
}

export { Price };
