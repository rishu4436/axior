import { finding, m, toNum, unavailable, type Finding, type SourceRef } from "../envelope";

/**
 * Venue-specific funding. Hyperliquid perps settle funding every hour (docs: "Funding is paid every hour"),
 * so annualization (rate × 24 × 365, simple) is valid for this venue only. Values are never mixed with other venues.
 */
export const HYPERLIQUID_INFO = "https://api.hyperliquid.xyz/info";
export const HL_INTERVAL_HOURS = 1;
export interface FundingPoint { t: number; rate: number; premium: number | null }

export async function hyperliquidFundingHistory(coin: string, startMs: number, endMs = Date.now(), fetchImpl: typeof fetch = fetch, maxPages = 40): Promise<FundingPoint[]> {
  const out: FundingPoint[] = [];
  let start = startMs;
  for (let i = 0; i < maxPages && start < endMs; i++) {
    const r = await fetchImpl(HYPERLIQUID_INFO, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "fundingHistory", coin, startTime: start, endTime: endMs }) });
    if (!r.ok) throw new Error(`Hyperliquid fundingHistory HTTP ${r.status}`);
    const page = (await r.json()) as { time: number; fundingRate: string; premium: string }[];
    if (!Array.isArray(page) || !page.length) break;
    for (const p of page) { const rate = toNum(p.fundingRate); if (rate != null && Number.isFinite(p.time)) out.push({ t: p.time, rate, premium: toNum(p.premium) }); }
    const lastT = page[page.length - 1]!.time;
    if (page.length < 500 || lastT <= start) break;
    start = lastT + 1;
  }
  const seen = new Set<number>();
  return out.filter((p) => (seen.has(p.t) ? false : (seen.add(p.t), true))).sort((a, b) => a.t - b.t);
}

export interface HlAssetCtx { coin: string; funding: number | null; openInterestBase: number | null; markPx: number | null; oraclePx: number | null; premium: number | null; dayNtlVlm: number | null; maxLeverage: number | null }
export async function hyperliquidContexts(fetchImpl: typeof fetch = fetch): Promise<{ at: number; assets: HlAssetCtx[] }> {
  const r = await fetchImpl(HYPERLIQUID_INFO, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "metaAndAssetCtxs" }) });
  if (!r.ok) throw new Error(`Hyperliquid metaAndAssetCtxs HTTP ${r.status}`);
  const [meta, ctxs] = (await r.json()) as [{ universe: { name: string; maxLeverage: number; isDelisted?: boolean }[] }, any[]];
  return { at: Date.now(), assets: meta.universe.map((u, i) => ({ coin: u.name, funding: toNum(ctxs[i]?.funding), openInterestBase: toNum(ctxs[i]?.openInterest), markPx: toNum(ctxs[i]?.markPx), oraclePx: toNum(ctxs[i]?.oraclePx), premium: toNum(ctxs[i]?.premium), dayNtlVlm: toNum(ctxs[i]?.dayNtlVlm), maxLeverage: u.maxLeverage ?? null })) };
}

/** AXIOR symbol → Hyperliquid perp name (1000-multiplied memecoins are prefixed with k). */
export const HL_COIN: Record<string, string> = { sol: "SOL", jup: "JUP", bonk: "kBONK", wif: "WIF", jto: "JTO", pyth: "PYTH", ray: "RAY", btc: "BTC", eth: "ETH" };

export function hlCurrent(subject: string, ctx: HlAssetCtx | undefined, fetchedAt: string): Finding {
  const source: SourceRef = { provider: "hyperliquid", endpoint: "POST /info metaAndAssetCtxs", fetchedAt, url: "https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint" };
  if (!ctx) return unavailable("funding.hyperliquid.current", subject, "Hyperliquid funding (current)", "ASSET_UNSUPPORTED", "Hyperliquid metaAndAssetCtxs", "No Hyperliquid perpetual for this asset.", [source]);
  const apr = ctx.funding != null ? ctx.funding * 24 * 365 * 100 : null;
  const oiUsd = ctx.openInterestBase != null && ctx.markPx != null ? ctx.openInterestBase * ctx.markPx : null;
  return finding({
    kind: "funding.hyperliquid.current", subject, title: "Hyperliquid funding (current)", value: { coin: ctx.coin, hourlyRate: ctx.funding, annualizedPct: apr, premium: ctx.premium, markPx: ctx.markPx, oraclePx: ctx.oraclePx, openInterestUsd: oiUsd, volume24hUsd: ctx.dayNtlVlm, maxLeverage: ctx.maxLeverage },
    availability: ctx.funding != null ? "AVAILABLE" : "PARTIAL", sources: [source],
    method: "Hyperliquid predicted hourly funding for the current hour; annualized = hourly × 24 × 365 (simple, Hyperliquid's 1-hour interval). OI USD = open interest (base) × mark.",
    caveats: ["Hyperliquid only; not comparable with venues that settle every 8 hours unless normalised to the same interval.", "Current-hour value moves until settlement."],
    metrics: [m("Hourly funding", ctx.funding != null ? ctx.funding * 100 : null, "pct"), m("Annualized", apr, "pct"), m("Open interest", oiUsd, "usd"), m("Mark", ctx.markPx, "price"), m("Premium", ctx.premium != null ? ctx.premium * 100 : null, "pct"), m("24h volume", ctx.dayNtlVlm, "usd")],
  });
}

export function hlHistory(subject: string, coin: string, pts: FundingPoint[], fetchedAt: string): Finding {
  const source: SourceRef = { provider: "hyperliquid", endpoint: "POST /info fundingHistory", fetchedAt, url: "https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint" };
  if (!pts.length) return unavailable("funding.hyperliquid.history", subject, "Hyperliquid funding history", "EMPTY", "Hyperliquid fundingHistory", "No settled funding returned.", [source]);
  const lastT = pts[pts.length - 1]!.t;
  const win = (h: number) => pts.filter((p) => p.t > lastT - h * 3600_000);
  const stats = (w: FundingPoint[]) => (w.length ? { n: w.length, meanHourly: w.reduce((s, p) => s + p.rate, 0) / w.length, annualizedPct: (w.reduce((s, p) => s + p.rate, 0) / w.length) * 24 * 365 * 100, positiveSharePct: (w.filter((p) => p.rate > 0).length / w.length) * 100, cumulativePct: w.reduce((s, p) => s + p.rate, 0) * 100 } : null);
  const s7 = stats(win(24 * 7)), s30 = stats(win(24 * 30));
  const hours = Math.round((lastT - pts[0]!.t) / 3600_000) + 1;
  return finding({
    kind: "funding.hyperliquid.history", subject, title: "Hyperliquid funding history", value: { coin, from: new Date(pts[0]!.t).toISOString(), to: new Date(lastT).toISOString(), points: pts.length, expectedHourly: hours, coveragePct: Math.min(100, (pts.length / hours) * 100), last7d: s7, last30d: s30 },
    availability: pts.length / hours > 0.95 ? "AVAILABLE" : "PARTIAL", sources: [{ ...source, sourceTimestamp: new Date(lastT).toISOString() }],
    method: "Settled hourly funding from Hyperliquid fundingHistory (paginated 500 rows/page). Mean, positive share and cumulative over 7 and 30 days; annualized = mean hourly × 8,760.",
    caveats: ["Positive funding: longs pay shorts. Hyperliquid venue only.", "Coverage shows gaps if Hyperliquid skipped any hour."],
    metrics: [m("7d annualized", s7?.annualizedPct ?? null, "pct"), m("30d annualized", s30?.annualizedPct ?? null, "pct"), m("30d positive hours", s30?.positiveSharePct ?? null, "pct"), m("30d cumulative", s30?.cumulativePct ?? null, "pct"), m("History from", new Date(pts[0]!.t).toISOString().slice(0, 10), "date"), m("Coverage", Math.min(100, (pts.length / hours) * 100), "pct")],
    series: [{ label: "Hourly funding %", unit: "pct", points: pts.slice(-24 * 30).map((p) => [p.t, p.rate * 100]) }],
  });
}

export interface FundingBacktestParams { notionalUsd: number; entryThresholdApr: number; exitThresholdApr: number; lookbackHours: number; feeBpsPerSide: number }
export interface FundingBacktestResult { venue: "hyperliquid"; coin: string; from: string; to: string; hours: number; hoursInPosition: number; trades: number; fundingPnlUsd: number; feesUsd: number; netPnlUsd: number; netReturnPct: number; annualizedPct: number | null; equity: [number, number][]; assumptions: string[] }

/**
 * Delta-neutral funding carry backtest (short perp + long spot), Hyperliquid hourly funding only.
 * Enter when the trailing mean annualized funding ≥ entry threshold; exit when ≤ exit threshold. Decisions use only past rates
 * (the rate settled at hour t is applied to a position opened before t). Fees charged on both legs per side.
 */
export function backtestFundingCarry(coin: string, pts: FundingPoint[], p: FundingBacktestParams): FundingBacktestResult {
  let inPos = false, funding = 0, fees = 0, trades = 0, hoursIn = 0;
  const equity: [number, number][] = [];
  const legFee = (p.notionalUsd * p.feeBpsPerSide) / 10_000 * 2; // perp + spot leg
  for (let i = 0; i < pts.length; i++) {
    if (inPos) { funding += p.notionalUsd * pts[i]!.rate; hoursIn++; }
    if (i + 1 >= p.lookbackHours) {
      const w = pts.slice(i + 1 - p.lookbackHours, i + 1);
      const apr = (w.reduce((s, x) => s + x.rate, 0) / w.length) * 8760 * 100;
      if (!inPos && apr >= p.entryThresholdApr) { inPos = true; fees += legFee; trades++; }
      else if (inPos && apr <= p.exitThresholdApr) { inPos = false; fees += legFee; trades++; }
    }
    // Include both legs of the forced close in the final point shown to users.
    if (i === pts.length - 1 && inPos) { fees += legFee; trades++; }
    equity.push([pts[i]!.t, funding - fees]);
  }
  const hours = pts.length, net = funding - fees;
  return {
    venue: "hyperliquid", coin, from: pts.length ? new Date(pts[0]!.t).toISOString() : "", to: pts.length ? new Date(pts[pts.length - 1]!.t).toISOString() : "", hours, hoursInPosition: hoursIn, trades,
    fundingPnlUsd: funding, feesUsd: fees, netPnlUsd: net, netReturnPct: (net / p.notionalUsd) * 100, annualizedPct: hours > 24 ? (net / p.notionalUsd) * (8760 / hours) * 100 : null, equity,
    assumptions: ["Short Hyperliquid perp + equal long spot; price P&L assumed to cancel (basis drift, liquidation and margin interest ignored).", `Fees ${p.feeBpsPerSide} bps per side on each leg; open position closed at the end.`, "Uses settled hourly funding only; no look-ahead (signal at hour t uses rates up to t, funding accrues from t+1).", "Hyperliquid funding only: not applicable to Jupiter Perps, which charge an hourly borrow fee instead of funding."],
  };
}
