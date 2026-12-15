"use client";
import Link from "next/link";
import { BG_ALERT_LABEL, BG_SECTION_LABEL, type BgAlertStatus, type BgEvent, type BgSection } from "@axior/intelligence/babygecko";
import type { BgStatement } from "@axior/intelligence/babygecko-narrate";
import { useNow } from "@/lib/hooks";
import { Calendar } from "./ProBrief";
import { fmtCompact, fmtUsd, fmtPct } from "@/lib/format";
import { useApp } from "@/store/app";
import { AvailabilityBadge } from "@/components/intel/FindingCard";
import { Price } from "./format";
import { PROVIDER, when, type BgData } from "./data";

const SECTION_KINDS: Partial<Record<BgSection, string[]>> = {
  overview: ["fundamentals.snapshot"], peg: ["stablecoin.peg"], rwa: ["rwa.profile"], technicals: ["technicals.daily", "technicals.volume"], levels: ["technicals.levels"],
  insights: ["context.insights"], news: ["context.news"], security: ["risk.token_security"], liquidity: ["liquidity.dex"], holders: ["holders.concentration", "holders.growth"],
  smart_money: ["onchain.flow", "onchain.large_trades", "smart.top_traders"], derivatives: ["derivatives.underlying", "funding.hyperliquid.current"], events: ["events.upcoming"],
};
export function Statement({ s }: { s: BgStatement }) {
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
export function SectionBlock({ d, section }: { d: BgData; section: BgSection }) {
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
export function SectionList({ d, sections }: { d: BgData; sections: BgSection[] }) {
  return <div className="space-y-3">{sections.map((s) => <SectionBlock key={s} d={d} section={s} />)}</div>;
}

export function BriefTab({ d, rwa }: { d: BgData; rwa: BgStatement[] }) {
  const supply = d.findings.find(f=>f.kind==="fundamentals.snapshot")?.value as {circulatingSupply:number;totalSupply:number;fdvUsd:number}|null;
  const sections = [...new Set<BgSection>([...d.sections,"security","liquidity"])].filter(sec=>
    sec === "portfolio" || sec === "execution" ||
    (!["rwa","smart_money","holders","news","events","insights","levels"].includes(sec) &&
      (d.statements.some(s=>s.section===sec) || d.findings.some(f=>SECTION_KINDS[sec]?.includes(f.kind) && !f.value))));
  return (
    <div className="space-y-3">
      {rwa.length > 0 && <section className="rounded-lg border border-line p-3" data-section="rwa"><h3 className="font-semibold text-fg">Issuer &amp; underlying</h3><ul className="space-y-1">{rwa.map((s, i) => <Statement key={i} s={s} />)}</ul></section>}
      <div className="divide-y divide-line rounded-lg border border-line px-3">
        {sections.map(sec => <details key={sec} className="py-2.5" open={sec === "peg" || (sec === "security" && d.profile === "memecoin")}>
          <summary className="cursor-pointer font-medium text-fg">{sec === "overview" ? "Valuation & supply" : BG_SECTION_LABEL[sec]}</summary>
          {sec === "overview" && supply && <p className="mt-2">Circulating {fmtCompact(supply.circulatingSupply)} · Total {fmtCompact(supply.totalSupply)} · FDV {fmtUsd(supply.fdvUsd,{compact:true})}</p>}
          <div className="mt-2"><SectionBlock d={d} section={sec}/></div>
        </details>)}
      </div>
    </div>
  );
}

export function LevelsTab({ d }: { d: BgData }) {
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

export function NewsTab({ d }: { d: BgData }) {
  const ins = d.findings.find((f) => f.kind === "context.insights");
  const news = d.findings.find((f) => f.kind === "context.news");
  const insItems = ((ins?.value as { items?: { title: string; description: string; postedAt: string | null }[] } | null)?.items ?? []).slice(0, 5);
  const nv = news?.value as { items?: { title: string; publisher: string; postedAt: string | null; url: string; alsoReportedBy?: { publisher: string; url: string }[] }[]; headlines?: number; stories?: number } | null;
  const newsItems = (nv?.items ?? []).slice(0, 10);
  return (
    <div className="space-y-3" data-testid="babygecko-news">
      <section data-section="insights">
        <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-3">CoinGecko Insights <span className="normal-case">(written by CoinGecko, shown verbatim)</span></h3>
        {insItems.length ? <ul className="space-y-2">{insItems.map((it, i) => <li key={i}><p className="font-medium text-fg">{it.title}</p><p className="line-clamp-3 text-fg-2">{it.description}</p><p className="text-[10px] text-fg-3">CoinGecko · {when(it.postedAt)}</p></li>)}</ul>
          : <p className="text-fg-3">{ins ? <><AvailabilityBadge a={ins.availability} /> {ins.caveats[0] ?? "No CoinGecko insights for this asset."}</> : "No CoinGecko insights for this asset."}</p>}
      </section>
      <section data-section="news">
        <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-3">News <span className="normal-case">(original sources{nv?.headlines != null && nv.stories != null && nv.headlines !== nv.stories ? ` · ${nv.headlines} headlines → ${nv.stories} stories` : ""})</span></h3>
        {newsItems.length ? <ul className="space-y-1.5">{newsItems.map((it, i) => <li key={i}><a href={it.url} target="_blank" rel="noopener noreferrer" className="font-medium text-fg hover:text-brand-fg">{it.title}</a><p className="text-[10px] text-fg-3">{it.publisher} · {when(it.postedAt)} · via CoinGecko /news{it.alsoReportedBy?.length ? <span data-testid="bg-news-also"> · also {it.alsoReportedBy.map((x) => x.publisher).filter((p, k, arr) => arr.indexOf(p) === k).join(", ")} (same story, counted once)</span> : null}</p></li>)}</ul>
          : <p className="text-fg-3">{news ? <><AvailabilityBadge a={news.availability} /> {news.caveats[0] ?? "No recent news."}</> : "No recent news."}</p>}
      </section>
    </div>
  );
}

export function EventsTab({ d, extra, sessionOpen }: { d: BgData; extra: BgEvent[]; sessionOpen: boolean | null }) {
  const f = d.findings.find((x) => x.kind === "events.upcoming");
  const evs = [...((f?.value as { events?: BgEvent[] } | null)?.events ?? []), ...extra];
  const now = useNow(30000);
  const session = sessionOpen == null ? null : sessionOpen ? "open" : "closed";
  return (
    <div className="space-y-3" data-testid="babygecko-events">
      <Calendar coin={d.asset.coingeckoId} extra={evs} now={now}/>
      {session != null && <p className="text-fg-2">The scheduled US equity session is <b>{session}</b>. Regular hours are 09:30–16:00 New York time, subject to exchange holidays and early closes.</p>}
    </div>
  );
}

export function ExposureBlock({ assetId, symbol }: { assetId: string; symbol: string }) {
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

export function AlertStatusList({ status }: { status: BgAlertStatus[] }) {
  return (
    <details className="rounded-md border border-line" data-testid="babygecko-alert-status">
      <summary className="cursor-pointer px-2 py-1.5 text-[11px] text-fg-3 hover:text-fg">Proactive alerts: what BabyGecko watches</summary>
      <ul className="space-y-1 p-2 text-[11px]">{status.map((s) => <li key={s.kind}><span className={s.state === "LIVE" ? "text-pos" : "text-fg-3"}>{s.state === "LIVE" ? "Live" : s.state === "NOT_APPLICABLE" ? "Not applicable" : "Coming soon"}</span> · <b className="text-fg">{BG_ALERT_LABEL[s.kind]}</b>: <span className="text-fg-2">{s.reason}</span></li>)}</ul>
    </details>
  );
}
