"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ChevronDown, ChevronUp, Maximize2, Minimize2, Pin, PinOff, X } from "lucide-react";
import { verifiedAssets } from "@axior/asset-registry";
import {
  BG_ALERT_LABEL, BG_PROFILE_LABEL, BG_SECTION_LABEL, BG_TAB_LABEL, BG_TABS, detectAlerts,
  type BgAlert, type BgAlertStatus, type BgProfile, type BgSection, type BgTab, type NewsLike,
} from "@axior/intelligence/babygecko";
import { answerQuestion, BG_QUESTIONS, type BgStatement } from "@axior/intelligence/babygecko-narrate";
import { api } from "@/lib/api";
import { useTradablePrices } from "@/lib/hooks";
import { fmtPct } from "@/lib/format";
import { useApp } from "@/store/app";
import { useBabyGecko, type BgMode } from "@/store/babygecko";
import { AvailabilityBadge, FindingCard } from "@/components/intel/FindingCard";
import type { Finding } from "@/components/intel/types";
import { GeckoMark } from "./GeckoMark";
import { Price } from "./format";
import { useRwaIntel } from "@/components/RwaIntel";
import type { BgEvent } from "@axior/intelligence/babygecko";

/** Tokenized-equity facts from AXIOR's RWA intelligence (issuer registry, Pyth, Token-2022 mint, Jupiter Lend/Kamino), as rule-based statements. */
function useRwaExtras(assetId: string, enabled: boolean): { statements: BgStatement[]; events: BgEvent[]; sessionOpen: boolean | null } {
  const q = useRwaIntel();
  return useMemo(() => {
    const d = q.data?.data;
    const x = enabled ? d?.assets.find((r) => r.assetId === assetId) : undefined;
    if (!d || !x) return { statements: [], events: [], sessionOpen: null };
    const at = new Date(d.fetchedAt).toISOString();
    const mk = (text: string, provider: string, endpoint: string, t: string | null = at, url?: string): BgStatement => ({ section: "rwa", text, findingId: `rwa:${assetId}`, kind: "rwa.profile", source: { provider, endpoint, at: t, ...(url ? { url } : {}) } });
    const out: BgStatement[] = [];
    if (x.issuer) out.push({ ...mk(`${x.symbol} is issued by ${x.issuer.legalName} (${x.issuer.jurisdiction.split(" (")[0]}).`, "axior", "AXIOR verified issuer registry", null, x.issuer.sources[0]?.url), details: [
      { label: "Issuer", value: x.issuer.legalName }, { label: "Jurisdiction", value: x.issuer.jurisdiction }, { label: "Regulator / status", value: x.issuer.regulator },
      { label: "Instrument", value: x.issuer.instrument }, { label: "Holder rights", value: x.issuer.holderRights }, { label: "Distribution", value: x.issuer.distribution },
    ] });
    if (x.underlying) out.push(mk(`It tracks ${x.underlying}${x.onChain?.multiplier != null ? `; the on-chain share multiplier is ${x.onChain.multiplier}` : ""}.`, "solana-rpc", "Token-2022 mint"));
    const so = x.reference.sessionOpen ?? null;
    if (so != null) out.push(mk(`The underlying US market is ${so ? "open" : "closed"} now (regular session Mon–Fri 09:30–16:00 New York; holidays not modeled).${so ? "" : " The token keeps trading on-chain, so it can drift from the underlying until the next open."}`, "axior", "US equity session clock"));
    if (x.reference.premiumPct != null) out.push(mk(`The token trades ${Number(x.reference.premiumPct) >= 0 ? "at a premium" : "at a discount"} of ${Math.abs(Number(x.reference.premiumPct)).toFixed(2)}% to its Pyth reference value.`, "pyth-hermes", x.reference.source, x.reference.underlying ? new Date(x.reference.underlying.publishTime).toISOString() : at));
    else if (x.reference.reason) out.push(mk(`Premium vs reference is withheld: ${x.reference.reason}`, "pyth-hermes", x.reference.source));
    const venues = [...new Set(x.collateral.map((c) => c.venue))].map((v) => { const cs = x.collateral.filter((c) => c.venue === v); return `${v === "jupiter-lend" ? "Jupiter Lend" : "Kamino"} (${cs.length} market${cs.length === 1 ? "" : "s"}, max LTV up to ${(Math.max(...cs.map((c) => c.maxLtv)) * 100).toFixed(0)}%)`; });
    if (venues.length) out.push(mk(`Accepted as collateral on ${venues.join(" and ")}.`, "jupiter", "Jupiter Lend + Kamino markets"));
    else out.push(mk(`No lending market in AXIOR's scope accepts ${x.symbol} as collateral.`, "jupiter", "Jupiter Lend + Kamino markets"));
    const pm = x.onChain?.pendingMultiplier;
    const events: BgEvent[] = pm ? [{ id: `multiplier:${pm.effectiveAt}`, title: `${x.symbol} share multiplier changes to ${pm.value}`, at: new Date(pm.effectiveAt).toISOString(), verified: true, detail: "Scheduled on-chain in the Token-2022 scaled-UI-amount extension (a corporate action such as a dividend or split).", source: { provider: "solana-rpc", endpoint: `mint ${x.mint.slice(0, 6)}…`, url: `https://solscan.io/token/${x.mint}` } }] : [];
    return { statements: out, events, sessionOpen: so };
  }, [q.data, assetId, enabled]);
}

interface BgData {
  asset: { id: string; symbol: string; name: string; icon: string | null; mint: string; coingeckoId: string | null };
  profile: BgProfile; tab: BgTab; sections: BgSection[]; findings: Finding[]; statements: BgStatement[];
  alerts: BgAlert[]; alertStatus: BgAlertStatus[]; latest: NewsLike[]; generatedAt: string;
}
const ASSETS = verifiedAssets();
const SECTION_KINDS: Partial<Record<BgSection, string[]>> = {
  overview: ["fundamentals.snapshot"], peg: ["stablecoin.peg"], rwa: ["rwa.profile"], technicals: ["technicals.daily", "technicals.volume"], levels: ["technicals.levels"],
  insights: ["context.insights"], news: ["context.news"], security: ["risk.token_security"], liquidity: ["liquidity.dex"], holders: ["holders.concentration", "holders.growth"],
  smart_money: ["onchain.flow", "onchain.large_trades", "smart.top_traders"], derivatives: ["derivatives.underlying", "funding.hyperliquid.current"], events: ["events.upcoming"],
};
const IST = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const when = (iso: string | null | undefined) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? `${IST.format(new Date(t))} IST` : "time not reported"; };
const PROVIDER: Record<string, string> = { coingecko: "CoinGecko", geckoterminal: "GeckoTerminal (CoinGecko)", "pyth-hermes": "Pyth", "solana-rpc": "Solana RPC", hyperliquid: "Hyperliquid", jupiter: "Jupiter", axior: "AXIOR", drift: "Drift" };

/** Ticker in the URL (/trade/{id}, /intelligence/asset/{id}); null on pages without one. */
function routeAsset(pathname: string): string | null {
  const m = pathname.match(/^\/(?:trade|intelligence\/asset)\/([a-z0-9-]+)/);
  return m && ASSETS.some((a) => a.id === m[1]) ? m[1]! : null;
}
function useMedia(q: string) {
  const [ok, setOk] = useState(false);
  useEffect(() => { const mq = window.matchMedia(q); const f = () => setOk(mq.matches); f(); mq.addEventListener("change", f); return () => mq.removeEventListener("change", f); }, [q]);
  return ok;
}
const fetchTab = (id: string, tab: BgTab) => api<BgData>(`/api/v1/intelligence/babygecko/${id}?tab=${tab}`);
const tabQuery = (id: string, tab: BgTab, enabled = true) => ({ queryKey: ["babygecko", id, tab], queryFn: () => fetchTab(id, tab), staleTime: 120_000, enabled, retry: 1 });

/** BabyGecko: AXIOR's context-aware market intelligence panel. Read-only; it never signs, sends or blocks a trade. */
export function BabyGecko() {
  const pathname = usePathname() ?? "/";
  const st = useBabyGecko();
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const desktop = useMedia("(min-width: 1024px)");
  const wide = useMedia("(min-width: 1280px)");
  const xl = useMedia("(min-width: 1440px)");
  const routed = routeAsset(pathname);
  const assetId = routed ?? st.assetId;

  // Follow the ticker; auto-open the quick brief once per newly selected ticker, only where it docks beside (not over) the chart and ticket.
  useEffect(() => {
    if (!hydrated || !routed) return;
    const s = useBabyGecko.getState();
    if (routed !== s.assetId) s.set({ assetId: routed });
    if (s.autoOpen && s.autoOpenedFor !== routed) { s.set({ autoOpenedFor: routed, ...(wide && s.mode === "mini" ? { mode: "brief", tab: "brief" } : {}) }); }
  }, [hydrated, routed, wide]);
  // Unpinned: leaving a ticker page folds the panel back to the capsule.
  useEffect(() => { if (hydrated && !routed && !useBabyGecko.getState().pinned && useBabyGecko.getState().mode !== "mini") useBabyGecko.getState().set({ mode: "mini" }); }, [hydrated, routed]);

  const brief = useQuery(tabQuery(assetId, "brief", hydrated));
  const alerts = useAlertsFor(assetId, brief.data?.data);
  if (!hydrated) return null;
  const mode = st.mode;
  const setMode = (m: BgMode) => st.set({ mode: m });

  if (desktop) {
    if (mode === "mini") return <MiniDock assetId={assetId} data={brief.data?.data} alerts={alerts.length} onOpen={() => setMode("brief")} />;
    return (
      <aside aria-label="BabyGecko" data-testid="babygecko" data-mode={mode}
        className={`flex min-h-0 shrink-0 flex-col border-l border-line bg-surface ${mode === "deep" ? "w-[480px]" : "w-[340px]"} ${(wide && mode === "brief") || (xl && mode === "deep") ? "relative" : "fixed bottom-0 right-0 top-12 z-40 shadow-2xl"}`}
        data-docked={(wide && mode === "brief") || (xl && mode === "deep") ? "true" : "false"}>
        <Panel assetId={assetId} routed={!!routed} mode={mode} setMode={setMode} alerts={alerts} />
      </aside>
    );
  }
  // Mobile: compact bottom sheet above the bottom navigation.
  if (mode === "mini") {
    return (
      <button onClick={() => setMode("brief")} data-testid="babygecko-mini" aria-label="Open BabyGecko"
        className="fixed inset-x-2 bottom-[60px] z-30 flex h-10 items-center gap-2 overflow-hidden whitespace-nowrap rounded-lg border border-line bg-surface/95 px-3 text-left text-[12px] shadow-lg backdrop-blur lg:hidden">
        <GeckoMark size={20} /><span className="sr-only">BabyGecko</span><Capsule assetId={assetId} data={brief.data?.data} />
        {alerts.length > 0 && <span className="rounded-full bg-brand px-1.5 text-[10px] font-semibold text-white">{alerts.length}</span>}
        <ChevronUp size={15} className="ml-auto text-fg-3" />
      </button>
    );
  }
  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 lg:hidden" onClick={() => setMode("mini")}>
      <div role="dialog" aria-label="BabyGecko" data-testid="babygecko" data-mode={mode} onClick={(e) => e.stopPropagation()}
        className={`flex flex-col rounded-t-xl border-t border-line bg-surface ${mode === "deep" ? "h-[92dvh]" : "h-[62dvh]"}`}>
        <div className="mx-auto mt-1.5 h-1 w-10 rounded-full bg-line-strong" aria-hidden />
        <Panel assetId={assetId} routed={!!routed} mode={mode} setMode={setMode} alerts={alerts} mobile />
      </div>
    </div>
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

function Capsule({ assetId, data }: { assetId: string; data?: BgData }) {
  const prices = useTradablePrices();
  const a = ASSETS.find((x) => x.id === assetId);
  const p = a?.coingeckoId ? prices.data?.data[a.coingeckoId] : undefined;
  const stance = data?.statements.find((s) => s.kind === "technicals.daily" && s.text.startsWith("Trend"));
  return (
    <span className="flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-fg-2" data-testid="babygecko-capsule">
      <span className="shrink-0 font-medium text-fg">{a?.symbol ?? assetId}</span>
      {p?.usd != null && <span className="num shrink-0"><Price x={p.usd} /></span>}
      {p?.change24h != null && <span className={`num ${p.change24h >= 0 ? "text-pos" : "text-neg"}`}>{fmtPct(p.change24h)}</span>}
      {stance && (() => { const t = stance.text.replace(/^Trend \(daily\): \S+ is /, "").replace(/\.$/, ""); const short = t.split(",")[0]!; return <><span data-testid="babygecko-capsule-trend" title={t} className="truncate text-fg-3 sm:hidden">· {short}</span><span title={t} className="hidden truncate text-fg-3 sm:inline">· {t}</span></>; })()}
    </span>
  );
}

function MiniDock({ assetId, data, alerts, onOpen }: { assetId: string; data?: BgData; alerts: number; onOpen: () => void }) {
  const a = ASSETS.find((x) => x.id === assetId);
  return (
    <button onClick={onOpen} data-testid="babygecko-mini" aria-label="Open BabyGecko quick brief" title="BabyGecko · Your market intelligence assistant"
      className="flex w-11 shrink-0 flex-col items-center gap-2 border-l border-line bg-surface py-3 text-fg-3 hover:bg-hover hover:text-fg">
      <GeckoMark size={24} />
      <span className="text-[10px] font-semibold text-fg [writing-mode:vertical-rl]">{a?.symbol ?? assetId}</span>
      {data && <span className="text-[9px] [writing-mode:vertical-rl]">{BG_PROFILE_LABEL[data.profile]}</span>}
      {alerts > 0 && <span className="rounded-full bg-brand px-1.5 text-[10px] font-semibold text-white" aria-label={`${alerts} alerts`}>{alerts}</span>}
      <span className="mt-auto text-[9px] [writing-mode:vertical-rl]">BabyGecko</span>
    </button>
  );
}

function IconBtn({ label, onClick, children, pressed, testId }: { label: string; onClick: () => void; children: ReactNode; pressed?: boolean; testId?: string }) {
  return <button onClick={onClick} aria-label={label} title={label} aria-pressed={pressed} data-testid={testId} className={`rounded p-1 hover:bg-hover hover:text-fg ${pressed ? "text-brand-fg" : "text-fg-3"}`}>{children}</button>;
}

function Panel({ assetId, routed, mode, setMode, alerts, mobile }: { assetId: string; routed: boolean; mode: BgMode; setMode: (m: BgMode) => void; alerts: BgAlert[]; mobile?: boolean }) {
  const st = useBabyGecko();
  const tab = st.tab;
  const deep = mode === "deep";
  const queries = useQueries({ queries: BG_TABS.map((t) => tabQuery(assetId, t, t === "brief" || t === tab || deep)) });
  const byTab = Object.fromEntries(BG_TABS.map((t, i) => [t, queries[i]!])) as Record<BgTab, (typeof queries)[number]>;
  const cur = byTab[tab];
  const brief = byTab.brief.data?.data;
  const d = cur.data?.data;
  const a = ASSETS.find((x) => x.id === assetId);
  const rwa = useRwaExtras(assetId, brief?.profile === "tokenized_equity");
  return (
    <>
      <header className="flex items-start gap-2 border-b border-line px-3 py-2">
        <GeckoMark size={26} className="mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold leading-tight text-fg">BabyGecko</p>
          <p className="text-[11px] leading-tight text-fg-3">Your market intelligence assistant</p>
        </div>
        <IconBtn label={st.pinned ? "Unpin BabyGecko" : "Pin BabyGecko open"} onClick={() => st.set({ pinned: !st.pinned })} pressed={st.pinned} testId="babygecko-pin">{st.pinned ? <Pin size={14} /> : <PinOff size={14} />}</IconBtn>
        {deep
          ? <IconBtn label="Quick brief" onClick={() => setMode("brief")} testId="babygecko-brief-mode"><Minimize2 size={14} /></IconBtn>
          : <IconBtn label="Deep research" onClick={() => setMode("deep")} testId="babygecko-expand"><Maximize2 size={14} /></IconBtn>}
        <IconBtn label="Collapse BabyGecko" onClick={() => setMode("mini")} testId="babygecko-collapse">{mobile ? <ChevronDown size={15} /> : <X size={14} />}</IconBtn>
      </header>
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-1.5 text-[11px]">
        {a?.icon && <img src={a.icon} alt="" width={16} height={16} className="rounded-full" />}
        {routed ? <span className="font-semibold text-fg" data-testid="babygecko-asset">{a?.symbol ?? assetId}</span> : (
          <select aria-label="Asset" value={assetId} onChange={(e) => st.set({ assetId: e.target.value })} data-testid="babygecko-asset-select" className="rounded border border-line bg-raised px-1 py-0.5 text-fg">
            {ASSETS.map((x) => <option key={x.id} value={x.id}>{x.symbol}</option>)}
          </select>
        )}
        <span className="truncate text-fg-3">{a?.name}</span>
        {brief && <span className="rounded bg-brand-soft px-1.5 py-px font-medium text-brand-fg" data-testid="babygecko-profile">{BG_PROFILE_LABEL[brief.profile]}</span>}
        <label className="ml-auto flex cursor-pointer items-center gap-1 text-fg-3" title="Open the quick brief automatically when you select a new ticker">
          <input type="checkbox" checked={st.autoOpen} onChange={(e) => st.set({ autoOpen: e.target.checked })} data-testid="babygecko-autoopen" className="accent-[var(--brand)]" />Auto-open
        </label>
      </div>
      {alerts.length > 0 && (
        <ul className="space-y-1 border-b border-line px-3 py-2" data-testid="babygecko-alerts" aria-label="BabyGecko alerts">
          {alerts.slice(0, 3).map((al) => (
            <li key={al.key} data-alert={al.kind} className={`flex items-start gap-2 rounded-md border px-2 py-1.5 text-[11px] ${al.severity === "warning" ? "border-warn/40 bg-warn-soft" : "border-line bg-raised"}`}>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-fg">{al.title}</p>
                <p className="text-fg-2">{al.detail}</p>
                <p className="text-[10px] text-fg-3">{BG_ALERT_LABEL[al.kind]} · {PROVIDER[al.source.provider] ?? al.source.provider} {al.source.endpoint} · {when(al.source.at)}{al.source.url && <> · <a href={al.source.url} target="_blank" rel="noopener noreferrer" className="text-brand-fg hover:underline">source</a></>}</p>
              </div>
              <button onClick={() => st.dismiss(al.key)} aria-label="Dismiss alert" className="rounded p-0.5 text-fg-3 hover:text-fg"><X size={12} /></button>
            </li>
          ))}
        </ul>
      )}
      <nav role="tablist" aria-label="BabyGecko sections" className="flex gap-0.5 overflow-x-auto border-b border-line px-2">
        {BG_TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => st.set({ tab: t })} data-testid={`babygecko-tab-${t}`}
            className={`whitespace-nowrap border-b-2 px-2 py-1.5 text-[12px] font-medium ${tab === t ? "border-brand text-fg" : "border-transparent text-fg-3 hover:text-fg-2"}`}>{BG_TAB_LABEL[t]}</button>
        ))}
      </nav>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3 text-[12px]" data-testid="babygecko-body" data-tab={tab}>
        {cur.isLoading && <p className="text-fg-3" data-testid="babygecko-loading">Reading {BG_TAB_LABEL[tab].toLowerCase()} data for {a?.symbol}…</p>}
        {cur.error && <p className="text-warn" data-testid="babygecko-error">Unavailable right now: {(cur.error as Error).message}. Nothing is shown rather than guessing.</p>}
        {d && tab === "brief" && <BriefTab d={d} rwa={rwa.statements} />}
        {d && tab === "levels" && <LevelsTab d={d} />}
        {d && tab === "news" && <NewsTab d={d} />}
        {d && tab === "onchain" && <SectionList d={d} sections={["smart_money", "holders", "security", "liquidity"]} />}
        {d && tab === "events" && <EventsTab d={d} extra={rwa.events} sessionOpen={rwa.sessionOpen} />}
        {d && deep && (
          <>
            <AskBabyGecko statements={[...rwa.statements, ...BG_TABS.flatMap((t) => byTab[t].data?.data.statements ?? [])]} symbol={a?.symbol ?? assetId} />
            <details className="rounded-md border border-line" data-testid="babygecko-evidence">
              <summary className="cursor-pointer px-2 py-1.5 text-[11px] text-fg-3 hover:text-fg">Evidence: every finding behind this tab ({d.findings.length})</summary>
              <div className="space-y-2 p-2">{d.findings.map((f) => <FindingCard key={f.id} f={f} />)}</div>
            </details>
            <AlertStatusList status={d.alertStatus} />
            <Link href={`/intelligence/asset/${assetId}`} className="inline-flex items-center gap-1 text-[11px] text-brand-fg hover:underline" data-testid="babygecko-research-link">Open the full research workspace<ArrowUpRight size={12} /></Link>
          </>
        )}
        {d && <p className="text-[10px] text-fg-3">Plain-English statements are generated by AXIOR&apos;s rules from computed data; each cites its source and time. Informational and read-only, not advice. Generated {when(d.generatedAt)}.</p>}
      </div>
      <footer className="border-t border-line px-3 py-1.5 text-[10px] text-fg-3" data-testid="babygecko-footer">
        Powered by CoinGecko &amp; AXIOR Intelligence{deep && <span className="block">Your edge in every market. · Market intelligence by AXIOR · Powered by CoinGecko data</span>}
      </footer>
    </>
  );
}

function Statement({ s }: { s: BgStatement }) {
  return (
    <li className="leading-relaxed text-fg-2" data-kind={s.kind}>
      {s.text}
      {s.details && s.details.length > 0 && (
        <details className="mt-0.5 inline-block align-top" data-testid="babygecko-issuer-details">
          <summary className="inline cursor-pointer text-[11px] text-brand-fg hover:underline">details</summary>
          <dl className="my-1 space-y-0.5 rounded border border-line bg-raised p-2 text-[11px]">{s.details.map((d) => <div key={d.label}><dt className="inline text-fg-3">{d.label}: </dt><dd className="inline text-fg-2">{d.value}</dd></div>)}</dl>
        </details>
      )}
      <span className="ml-1 text-[10px] text-fg-3">— {PROVIDER[s.source.provider] ?? s.source.provider} · {when(s.source.at)}{s.source.url && <> · <a href={s.source.url} target="_blank" rel="noopener noreferrer" className="text-brand-fg hover:underline">source</a></>}</span>
    </li>
  );
}

/** Statements for one section, or the honest reason its data is missing. */
function SectionBlock({ d, section }: { d: BgData; section: BgSection }) {
  const kinds = SECTION_KINDS[section] ?? [];
  const sts = d.statements.filter((s) => s.section === section);
  const missing = d.findings.filter((f) => kinds.includes(f.kind) && !["AVAILABLE", "PARTIAL", "STALE"].includes(f.availability));
  if (section === "portfolio") return <ExposureBlock assetId={d.asset.id} symbol={d.asset.symbol} />;
  if (section === "execution") return (
    <section data-section="execution"><h3 className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-fg-3">{BG_SECTION_LABEL.execution}</h3>
      <p className="text-fg-2">Price impact, minimum received and the full true cost are quoted per order in the trade ticket from a live Jupiter quote. BabyGecko warns here if your order is large against pool reserves.</p></section>
  );
  if (!sts.length && !missing.length) return null;
  return (
    <section data-section={section}>
      <h3 className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-fg-3">{BG_SECTION_LABEL[section]}</h3>
      {sts.length > 0 && <ul className="space-y-1">{sts.map((s, i) => <Statement key={i} s={s} />)}</ul>}
      {!sts.length && missing.map((f) => <p key={f.id} className="flex flex-wrap items-center gap-1.5 text-fg-3"><AvailabilityBadge a={f.availability} />{f.title}: {f.caveats[0] ?? "not available"}</p>)}
    </section>
  );
}
function SectionList({ d, sections }: { d: BgData; sections: BgSection[] }) {
  return <div className="space-y-3">{sections.map((s) => <SectionBlock key={s} d={d} section={s} />)}</div>;
}

function BriefTab({ d, rwa }: { d: BgData; rwa: BgStatement[] }) {
  return (
    <div className="space-y-3" data-testid="babygecko-brief">
      {d.sections.map((sec) => sec === "rwa"
        ? (rwa.length > 0 && <section key="rwa" data-section="rwa"><h3 className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-fg-3">{BG_SECTION_LABEL.rwa}</h3><ul className="space-y-1">{rwa.map((s, i) => <Statement key={i} s={s} />)}</ul></section>)
        : <SectionBlock key={sec} d={d} section={sec} />)}
    </div>
  );
}

function LevelsTab({ d }: { d: BgData }) {
  const f = d.findings.find((x) => x.kind === "technicals.levels");
  const v = f?.value as { close: number; supports: Zone[]; resistances: Zone[]; breakout: { trigger: number } | null; invalidation: { trigger: number } | null } | null | undefined;
  return (
    <div className="space-y-3" data-testid="babygecko-levels">
      {v && (
        <div className="rounded-md border border-line bg-raised p-2 text-[11px]" aria-label="Price ladder">
          {v.breakout && <LadderRow label="Breakout above" price={v.breakout.trigger} tone="text-pos" />}
          {v.resistances.slice().reverse().map((z, i) => <LadderRow key={`r${i}`} label={`Resistance${z.inZone ? " (price inside)" : ""}`} price={z.low} high={z.high} touches={z.touches} dist={z.distancePct} tone="text-neg" />)}
          <LadderRow label="Last daily close" price={v.close} tone="text-fg font-semibold" />
          {v.supports.map((z, i) => <LadderRow key={`s${i}`} label={`Support${z.inZone ? " (price inside)" : ""}`} price={z.low} high={z.high} touches={z.touches} dist={z.distancePct} tone="text-pos" />)}
          {v.invalidation && <LadderRow label="Invalidation below" price={v.invalidation.trigger} tone="text-neg" />}
        </div>
      )}
      <SectionList d={d} sections={["levels", "technicals", "peg"]} />
      {f && <p className="text-[10px] text-fg-3">Method: {f.method}</p>}
    </div>
  );
}
interface Zone { low: number; high: number; touches: number; distancePct: number; inZone: boolean }

function LadderRow({ label, price, high, touches, dist, tone }: { label: string; price: number; high?: number; touches?: number; dist?: number; tone: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-line/50 py-0.5 last:border-0">
      <span className={tone}>{label}</span>
      <span className="num text-fg"><Price x={price} />{high != null && high !== price ? <>–<Price x={high} /></> : null}{dist != null && <span className="ml-1 text-fg-3">{fmtPct(dist)}</span>}{touches != null && <span className="ml-1 text-fg-3">· {touches}×</span>}</span>
    </div>
  );
}

function NewsTab({ d }: { d: BgData }) {
  const ins = d.findings.find((f) => f.kind === "context.insights");
  const news = d.findings.find((f) => f.kind === "context.news");
  const insItems = ((ins?.value as { items?: { title: string; description: string; postedAt: string | null }[] } | null)?.items ?? []).slice(0, 5);
  const newsItems = ((news?.value as { items?: { title: string; publisher: string; postedAt: string | null; url: string }[] } | null)?.items ?? []).slice(0, 10);
  return (
    <div className="space-y-3" data-testid="babygecko-news">
      <section data-section="insights">
        <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-3">CoinGecko Insights <span className="normal-case">(written by CoinGecko, shown verbatim)</span></h3>
        {insItems.length ? <ul className="space-y-2">{insItems.map((it, i) => <li key={i}><p className="font-medium text-fg">{it.title}</p><p className="line-clamp-3 text-fg-2">{it.description}</p><p className="text-[10px] text-fg-3">CoinGecko · {when(it.postedAt)}</p></li>)}</ul>
          : <p className="text-fg-3">{ins ? <><AvailabilityBadge a={ins.availability} /> {ins.caveats[0] ?? "No CoinGecko insights for this asset."}</> : "No CoinGecko insights for this asset."}</p>}
      </section>
      <section data-section="news">
        <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-3">News <span className="normal-case">(original sources)</span></h3>
        {newsItems.length ? <ul className="space-y-1.5">{newsItems.map((it, i) => <li key={i}><a href={it.url} target="_blank" rel="noopener noreferrer" className="font-medium text-fg hover:text-brand-fg">{it.title}</a><p className="text-[10px] text-fg-3">{it.publisher} · {when(it.postedAt)} · via CoinGecko /news</p></li>)}</ul>
          : <p className="text-fg-3">{news ? <><AvailabilityBadge a={news.availability} /> {news.caveats[0] ?? "No recent news."}</> : "No recent news."}</p>}
      </section>
    </div>
  );
}

function EventsTab({ d, extra, sessionOpen }: { d: BgData; extra: BgEvent[]; sessionOpen: boolean | null }) {
  const f = d.findings.find((x) => x.kind === "events.upcoming");
  const evs = [...((f?.value as { events?: BgEvent[] } | null)?.events ?? []), ...extra];
  const session = sessionOpen == null ? null : sessionOpen ? "open" : "closed";
  return (
    <div className="space-y-3" data-testid="babygecko-events">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-fg-3">Upcoming asset catalysts</h3>
      <p className="text-[11px] text-fg-3">Verified events only, with their scheduled time and original source.</p>
      {evs.length ? <ul className="space-y-2">{evs.map((e) => <li key={e.id}><p className="font-medium text-fg">{e.title}</p><p className="text-fg-2">{e.detail}</p><p className="text-[10px] text-fg-3">{when(e.at)} · {PROVIDER[e.source.provider] ?? e.source.provider} {e.source.url ? <a href={e.source.url} target="_blank" rel="noopener noreferrer" className="text-brand-fg hover:underline">{e.source.endpoint}</a> : e.source.endpoint}</p></li>)}</ul>
        : <p className="text-fg-3" data-testid="babygecko-events-empty">{f ? <>No upcoming verified events. {f.caveats[0]}</> : "No verified events."}</p>}
      {session != null && <p className="text-fg-2">Underlying US equity session is <b>{String(session)}</b> now (Mon–Fri 09:30–16:00 New York; exchange holidays are not modeled, so this is not listed as an event).</p>}
    </div>
  );
}

function ExposureBlock({ assetId, symbol }: { assetId: string; symbol: string }) {
  const mode = useApp((s) => s.mode);
  const demo = useApp((s) => s.demo);
  const h = demo?.spot[assetId];
  const perps = (demo?.perps ?? []).filter((p) => p.assetId === assetId && p.status === "OPEN");
  return (
    <section data-section="portfolio"><h3 className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-fg-3">{BG_SECTION_LABEL.portfolio}</h3>
      {mode === "demo"
        ? <p className="text-fg-2">{h && Number(h.quantity) > 0 ? `Demo account holds ${Number(h.quantity).toLocaleString("en-US", { maximumFractionDigits: 6 })} ${symbol}` : `Demo account holds no ${symbol}`}{perps.length ? ` and ${perps.length} open demo perp position${perps.length === 1 ? "" : "s"}` : ""}.</p>
        : <p className="text-fg-2">Live exposure is read from your connected wallet on <Link href="/portfolio" className="text-brand-fg hover:underline">Portfolio</Link>.</p>}
    </section>
  );
}

/** Deep research Q&A, answered only from statements AXIOR computed (no language model). */
function AskBabyGecko({ statements, symbol }: { statements: BgStatement[]; symbol: string }) {
  const [q, setQ] = useState<string>("");
  const [asked, setAsked] = useState<string | null>(null);
  const uniq = useMemo(() => { const seen = new Set<string>(); return statements.filter((s) => (seen.has(s.text) ? false : (seen.add(s.text), true))); }, [statements]);
  const ans = asked ? answerQuestion(asked, uniq) : null;
  return (
    <section className="rounded-md border border-line p-2" data-testid="babygecko-ask">
      <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-3">Ask BabyGecko about {symbol}</h3>
      <div className="mb-1.5 flex flex-wrap gap-1">{BG_QUESTIONS.map((x) => <button key={x.id} onClick={() => { setAsked(x.id); setQ(x.label); }} className={`rounded-full border px-2 py-0.5 text-[11px] ${asked === x.id ? "border-brand text-fg" : "border-line text-fg-2 hover:text-fg"}`}>{x.label}</button>)}</div>
      <form onSubmit={(e) => { e.preventDefault(); if (q.trim()) setAsked(q.trim()); }} className="flex gap-1">
        <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={200} placeholder="e.g. where is support?" data-testid="babygecko-question" className="min-w-0 flex-1 rounded border border-line bg-raised px-2 py-1 text-[12px]" />
        <button type="submit" className="rounded border border-line px-2 py-1 text-[12px] hover:bg-hover" data-testid="babygecko-ask-run">Ask</button>
      </form>
      {ans && (
        <div className="mt-2" data-testid="babygecko-answer">
          {ans.unanswered
            ? <p className="text-fg-3">{ans.intents.length ? "The data needed for that is not available for this asset right now, so BabyGecko will not guess." : "BabyGecko answers from computed data about trend, levels, token safety, liquidity, trader flow and recent news. Try one of the questions above."}</p>
            : <ul className="space-y-1">{ans.statements.map((s, i) => <Statement key={i} s={s} />)}</ul>}
        </div>
      )}
    </section>
  );
}

function AlertStatusList({ status }: { status: BgAlertStatus[] }) {
  return (
    <details className="rounded-md border border-line" data-testid="babygecko-alert-status">
      <summary className="cursor-pointer px-2 py-1.5 text-[11px] text-fg-3 hover:text-fg">Proactive alerts: what BabyGecko watches</summary>
      <ul className="space-y-1 p-2 text-[11px]">{status.map((s) => <li key={s.kind}><span className={s.state === "LIVE" ? "text-pos" : "text-fg-3"}>{s.state === "LIVE" ? "Live" : s.state === "NOT_APPLICABLE" ? "Not applicable" : "Coming soon"}</span> · <b className="text-fg">{BG_ALERT_LABEL[s.kind]}</b>: <span className="text-fg-2">{s.reason}</span></li>)}</ul>
    </details>
  );
}
