import "server-only";
import { byId } from "@axior/asset-registry";
import type { CgEnvelope } from "@axior/coingecko";
import {
  aggregateCandles, availabilityFromError, BG_SECTION_ORDER, INTRADAY_FACTORS, validClosedCandles, bgHasLevels, bgProfile, detectAlerts, finding, hlCurrent, HL_COIN, hyperliquidContexts, iso, keyLevels, m, narrate,
  technicals, underlyingSummary, unavailable, volumeState, type BgAlert, type BgAlertStatus, type BgEvent, type BgProfile, type BgStatement, type BgTab, type Finding, type NewsLike, type SourceRef,
} from "@axior/intelligence";
import { ctx } from "../context";
import { researchTab } from "./research";

const P1 = { priority: "P1" as const };
const cgSrc = (e: CgEnvelope<unknown>): SourceRef => ({ provider: "coingecko", endpoint: e.endpoint, fetchedAt: iso(e.fetchedAt) });
async function safe(kind: string, subject: string, title: string, method: string, fn: () => Promise<Finding | Finding[]>): Promise<Finding[]> {
  try { const r = await fn(); return Array.isArray(r) ? r : [r]; }
  catch (e) { const a = availabilityFromError(e); return [unavailable(kind, subject, title, a.availability, method, a.reason)]; }
}

/**
 * Daily OHLC for ~358 days in two 179-day windows (CoinGecko's range cap). `to` is floored to the hour so every caller in that hour
 * shares one cache key (the OHLC range TTL is 30 minutes): at most ~2 credits per asset per hour regardless of traffic.
 */
export async function dailyOhlc(cgId: string): Promise<{ rows: [number, number, number, number, number][]; source: SourceRef; closesOnly: boolean }> {
  const { cg, cgi, flags } = ctx();
  const dailyCloses = async () => {
    const e = await cg.coinMarketChart(cgId, 365);
    // Exclude CoinGecko's rolling final observation from daily indicators.
    const rows = ((e.data as { prices: [number, number][] }).prices ?? [])
      .filter(([t,p]) => t % 86400000 === 0 && t <= e.fetchedAt && Number.isFinite(p) && p > 0)
      .map(([t, p]) => [t, p, p, p, p] as [number, number, number, number, number]);
    return { rows, source: cgSrc(e), closesOnly: true };
  };
  if (flags.coingeckoPlan === "keyless") return dailyCloses();
  // Each window ≤ 179 days (CoinGecko rejects > 180 daily); two windows give ~358 bars for SMA200.
  const to = Math.floor(Date.now() / 3600_000) * 3600, mid = to - 179 * 86400, from = mid - 179 * 86400;
  try {
    const [older, recent] = await Promise.all([cgi.coinOhlcRange(cgId, from, mid, "daily", P1), cgi.coinOhlcRange(cgId, mid, to, "daily", P1)]);
    const seen = new Set<number>();
    const rows = [...(older.data as number[][]), ...(recent.data as number[][])].filter((r) => (seen.has(r[0]!) ? false : (seen.add(r[0]!), true))) as [number, number, number, number, number][];
    return { rows, source: cgSrc(recent), closesOnly: false };
  } catch (err) {
    if (availabilityFromError(err).availability !== "ENTITLEMENT_DENIED") throw err;
    return dailyCloses();
  }
}

async function technicalSet(s: string, cgId: string | null | undefined, tokenizedEquity: boolean): Promise<Finding[]> {
  if (!cgId) return [unavailable("technicals.levels", s, "Key levels (daily)", "ASSET_UNSUPPORTED", "CoinGecko coin id", "This asset has no CoinGecko coin id in the verified registry.")];
  const { cg } = ctx();
  const [ohlc, chart] = await Promise.allSettled([dailyOhlc(cgId), cg.coinMarketChart(cgId, 365)]);
  const vols = chart.status === "fulfilled" ? ((chart.value.data as { total_volumes?: [number, number][] }).total_volumes ?? []) : [];
  const out: Finding[] = [];
  if (ohlc.status === "fulfilled") {
    const { rows, source, closesOnly } = ohlc.value;
    out.push(technicals(s, rows, source, { tokenizedEquity, closesOnly }));
    out.push(keyLevels(s, rows, source, { volumes: vols, closesOnly }));
  } else {
    const a = availabilityFromError(ohlc.reason);
    out.push(unavailable("technicals.daily", s, "Technical state (daily)", a.availability, "OHLC", a.reason), unavailable("technicals.levels", s, "Key levels (daily)", a.availability, "OHLC", a.reason));
  }
  if (chart.status === "fulfilled") out.push(volumeState(s, vols, cgSrc(chart.value)));
  else { const a = availabilityFromError(chart.reason); out.push(unavailable("technicals.volume", s, "Volume vs 30-day average", a.availability, "/coins/{id}/market_chart", a.reason)); }
  return out;
}

async function derivativesSet(s: string, cgId: string | null | undefined, assetId: string): Promise<Finding[]> {
  const { cgi } = ctx();
  const hl = HL_COIN[assetId];
  const parts = await Promise.all([
    cgId ? safe("derivatives.underlying", s, "Derivatives summary (all venues)", "/derivatives/underlyings", async () => { const e = await cgi.derivativesUnderlyings({ coin_ids: cgId, underlying_type: "coin" }, P1); return underlyingSummary(s, e.data as never, cgId, cgSrc(e)); }) : Promise.resolve([]),
    hl ? safe("funding.hyperliquid.current", s, "Hyperliquid funding (current)", "Hyperliquid", async () => { const c = await hyperliquidContexts(); return hlCurrent(s, c.assets.find((x) => x.coin === hl), iso(c.at)!); }) : Promise.resolve([]),
  ]);
  return parts.flat();
}

function eventsFinding(s: string, events: BgEvent[], profile: BgProfile): Finding {
  if (events.length) {
    return finding({
      kind: "events.upcoming", subject: s, title: "Upcoming verified events", value: { events }, availability: "AVAILABLE",
      sources: events.map((e) => ({ provider: e.source.provider as SourceRef["provider"], endpoint: e.source.endpoint, fetchedAt: new Date().toISOString(), ...(e.source.url ? { url: e.source.url } : {}) })),
      method: "Only events scheduled in a verifiable source (on-chain program state) are listed.", caveats: [],
      table: { columns: ["When (UTC)", "Event", "Source"], rows: events.map((e) => [e.at.slice(0, 16).replace("T", " "), e.title, e.source.endpoint]) },
    });
  }
  return unavailable("events.upcoming", s, "Upcoming verified events", "EMPTY", profile === "tokenized_equity" ? "Token-2022 scheduled multiplier changes" : "verified event sources",
    profile === "tokenized_equity"
      ? "Earnings dates are not shown: AXIOR has no verified earnings-calendar source connected. Scheduled on-chain multiplier changes (corporate actions) are read from the token mint."
      : "No timed on-chain events. See the brief for reviewed calendar dates.");
}

function alertStatus(profile: BgProfile, hasLevels: boolean): BgAlertStatus[] {
  return [
    { kind: "resistance_approach", state: hasLevels ? "LIVE" : "NOT_APPLICABLE", reason: hasLevels ? "Watches the nearest computed resistance zone (daily levels)." : "Not meaningful for a pegged asset." },
    { kind: "new_development", state: "LIVE", reason: "CoinGecko news and insights published in the last 24 hours." },
    { kind: "liquidity_warning", state: "LIVE", reason: "Compares the order size you type in the trade ticket with DEX pool reserves." },
    { kind: "holder_concentration", state: "WAITING_ON_DATA", reason: "Needs two AXIOR snapshots of holder concentration a day apart; persistent storage is not configured yet." },
    { kind: "upcoming_event", state: profile === "tokenized_equity" ? "LIVE" : "WAITING_ON_DATA", reason: profile === "tokenized_equity" ? "On-chain scheduled multiplier changes (corporate actions)." : "Calendar dates are shown in the brief. Only exact on-chain times can trigger alerts." },
    { kind: "financing_opportunity", state: "WAITING_ON_DATA", reason: "Coming soon in BabyGecko: needs an open position; the refinancing estimate is available today on Funding." },
  ];
}

export interface BabyGeckoResponse {
  asset: { id: string; symbol: string; name: string; icon: string | null; mint: string; coingeckoId: string | null };
  profile: BgProfile;
  tab: BgTab;
  sections: string[];
  findings: Finding[];
  statements: BgStatement[];
  alerts: BgAlert[];
  alertStatus: BgAlertStatus[];
  latest: NewsLike[];
  generatedAt: string;
}

export async function babyGecko(assetId: string, tab: BgTab): Promise<BabyGeckoResponse> {
  const a = byId(assetId);
  if (!a) throw Object.assign(new Error(`Unknown asset ${assetId}`), { status: 404 });
  const s = a.id, cgId = a.coingeckoId;
  let profile = bgProfile(a);
  const lv = bgHasLevels(profile);
  const findings: Finding[] = [];
  const events: BgEvent[] = [];
  const tabFindings = (t: Parameters<typeof researchTab>[1]) => researchTab(s, t).then((r) => r.findings as Finding[]).catch((e) => { const av = availabilityFromError(e); return [unavailable(`research.${t}`, s, t, av.availability, "research", av.reason)]; });

  switch (tab) {
    case "brief": {
      const eq = profile === "tokenized_equity";
      const [tech, ov, risk, der] = await Promise.all([
        lv ? technicalSet(s, cgId, eq) : Promise.resolve([] as Finding[]),
        tabFindings("overview"),
        tabFindings("risk"),
        profile === "stablecoin" || eq ? Promise.resolve([] as Finding[]) : derivativesSet(s, cgId, a.id),
      ]);
      findings.push(...ov, ...tech, ...risk, ...der);
      break;
    }
    case "levels": {
      if (!lv) findings.push(...(await tabFindings("overview")).filter((f) => f.kind === "stablecoin.peg"), unavailable("technicals.levels", s, "Key levels (daily)", "NOT_APPLICABLE", "levels engine", "Support and resistance are not meaningful for a stablecoin; the peg deviation is shown instead."));
      else findings.push(...(await technicalSet(s, cgId, profile === "tokenized_equity")));
      break;
    }
    case "news": findings.push(...(await tabFindings("news"))); break;
    case "onchain": {
      const [oc, ho, risk] = await Promise.all([tabFindings("onchain"), tabFindings("holders"), tabFindings("risk")]);
      findings.push(...oc, ...ho, ...risk);
      break;
    }
    case "events": {
      // Tokenized-equity corporate actions (scheduled Token-2022 multiplier changes) are added by the panel from /api/v1/rwa/intelligence.
      findings.push(eventsFinding(s, events, profile));
      break;
    }
  }
  const fund = findings.find((f) => f.kind === "fundamentals.snapshot");
  profile = bgProfile(a, (fund?.value as { categories?: string[] } | null)?.categories ?? null);

  const latest: NewsLike[] = [];
  for (const f of findings) {
    if (f.kind === "context.insights" && f.value) for (const it of ((f.value as { items: { title: string; postedAt: string | null }[] }).items ?? []).slice(0, 5)) latest.push({ kind: "insight", title: it.title, postedAt: it.postedAt });
    if (f.kind === "context.news" && f.value) for (const it of ((f.value as { items: { title: string; postedAt: string | null; url: string; publisher: string }[] }).items ?? []).slice(0, 5)) latest.push({ kind: "news", title: it.title, postedAt: it.postedAt, url: it.url, publisher: it.publisher });
  }
  const levelsF = findings.find((f) => f.kind === "technicals.levels");
  const alerts = detectAlerts({
    subject: s, symbol: a.symbol, now: Date.now(), latest, events,
    levels: levelsF ? { value: levelsF.value as never, fetchedAt: levelsF.sources[0]?.fetchedAt ?? null, endpoint: levelsF.sources[0]?.endpoint ?? "OHLC" } : null,
  });
  return {
    asset: { id: a.id, symbol: a.symbol, name: a.name, icon: a.icon ?? null, mint: a.mint, coingeckoId: cgId ?? null },
    profile, tab, sections: BG_SECTION_ORDER[profile], findings, statements: narrate(findings, a.symbol), alerts, alertStatus: alertStatus(profile, lv), latest, generatedAt: new Date().toISOString(),
  };
}

/**
 * Intraday support/resistance (spec §7.1/§7.2) for "1h" | "2h" | "3h" | "4h". Paid plans: 30 days of CoinGecko hourly OHLC
 * (/coins/{id}/ohlc/range interval=hourly), validated, closed-only, aggregated to UTC-aligned 2h/3h/4h with incomplete buckets rejected.
 * Keyless/demo: only 4h is available (CoinGecko auto-granularity, 30 days); 1h/2h/3h are reported unavailable, never substituted.
 */
export async function intradayLevels(assetId: string, tf: string): Promise<{ finding: Finding; statements: BgStatement[] }> {
  const a = byId(assetId);
  if (!a) throw Object.assign(new Error(`Unknown asset ${assetId}`), { status: 404 });
  const factor = INTRADAY_FACTORS[tf];
  if (!factor) throw Object.assign(new Error(`timeframe must be one of ${Object.keys(INTRADAY_FACTORS).join(", ")}`), { status: 400 });
  const s = a.id, cgId = a.coingeckoId, title = `Key levels (${tf})`;
  const done = (f: Finding) => ({ finding: f, statements: narrate([f], a.symbol) });
  if (!bgHasLevels(bgProfile(a))) return done(unavailable("technicals.levels", s, title, "NOT_APPLICABLE", "levels engine", "Support and resistance are not meaningful for a stablecoin."));
  if (!cgId) return done(unavailable("technicals.levels", s, title, "ASSET_UNSUPPORTED", "CoinGecko coin id", "This asset has no CoinGecko coin id in the verified registry."));
  const { cg, cgi, flags } = ctx();
  const H = 3600_000, now = Date.now();
  const restricted = (why: string) => done(unavailable("technicals.levels", s, title, "ENTITLEMENT_DENIED", "CoinGecko hourly OHLC", why));
  if (flags.coingeckoPlan !== "keyless") {
    try {
      // `to` floored to the hour: every caller in that hour shares one cache key.
      const to = Math.floor(now / H) * 3600, from = to - 30 * 86400;
      const e = await cgi.coinOhlcRange(cgId, from, to, "hourly", P1);
      const chk = validClosedCandles(e.data as number[][], now, H);
      const ag = aggregateCandles(chk.rows, H, factor, now);
      const note = [factor === 1 ? "CoinGecko hourly candles" : `UTC-aligned from CoinGecko hourly candles; ${ag.rejectedBuckets} incomplete bucket${ag.rejectedBuckets === 1 ? "" : "s"} rejected`,
        chk.invalid ? `${chk.invalid} invalid candle${chk.invalid === 1 ? "" : "s"} dropped` : "", chk.incomplete ? "open candle excluded" : ""].filter(Boolean).join("; ");
      return done(keyLevels(s, ag.rows, cgSrc(e), { timeframe: tf, candleNote: note }));
    } catch (err) {
      const av = availabilityFromError(err);
      if (av.availability !== "ENTITLEMENT_DENIED") return done(unavailable("technicals.levels", s, title, av.availability, "CoinGecko hourly OHLC", `${tf} candles could not be fetched (${av.reason}). No levels were computed.`));
    }
  }
  if (tf !== "4h") return restricted(`${tf} levels need CoinGecko hourly candles, which this deployment's CoinGecko plan does not include. 4h and daily levels are available.`);
  let e: Awaited<ReturnType<typeof cg.coinOhlc>>;
  try { e = await cg.coinOhlc(cgId, 30); } catch (err) {
    const av = availabilityFromError(err);
    return done(unavailable("technicals.levels", s, title, av.availability, "CoinGecko OHLC", `4h candles could not be fetched (${av.reason}). No levels were computed.`));
  }
  const chk = validClosedCandles(e.data, now, 4 * H);
  return done(keyLevels(s, chk.rows, cgSrc(e), { timeframe: "4h", candleNote: `CoinGecko auto-granularity 4h candles${chk.incomplete ? "; open candle excluded" : ""}` }));
}
