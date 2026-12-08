import type { QueryClient } from "@tanstack/react-query";
import { verifiedAssets } from "@axior/asset-registry";
import { CHART_INTERVALS, fibRetracement, type FibResult } from "@axior/babygecko";
import type { BgAlert, BgAlertStatus, BgEvent, BgProfile, BgSection, BgTab, NewsLike } from "@axior/intelligence/babygecko";
import type { BgStatement } from "@axior/intelligence/babygecko-narrate";
import { api } from "@/lib/api";
import type { Finding } from "@/components/intel/types";
import type { RwaIntelAsset } from "@/components/RwaIntel";
import type { BgUiTab } from "@/store/babygecko";

export interface BgData {
  asset: { id: string; symbol: string; name: string; icon: string | null; mint: string; coingeckoId: string | null };
  profile: BgProfile; tab: BgTab; sections: BgSection[]; findings: Finding[]; statements: BgStatement[];
  alerts: BgAlert[]; alertStatus: BgAlertStatus[]; latest: NewsLike[]; generatedAt: string;
}
export const ASSETS = verifiedAssets();
/** UI tab → read-only API tab. Risk and On-chain share the on-chain bundle; Chat uses the brief for context. */
export const API_TAB: Record<BgUiTab, BgTab> = { brief: "brief", chat: "brief", levels: "levels", news: "news", onchain: "onchain", risk: "onchain", events: "events" };
export const fetchTab = (id: string, tab: BgTab) => api<BgData>(`/api/v1/intelligence/babygecko/${id}?tab=${tab}`);
export const tabQuery = (id: string, tab: BgTab, enabled = true) => ({ queryKey: ["babygecko", id, tab], queryFn: () => fetchTab(id, tab), staleTime: 120_000, enabled, retry: 1 });
/** Intraday support/resistance (1h/2h/3h/4h) from the read-only levels route. */
export const intradayLevelsQuery = (id: string, tf: string) => ({ queryKey: ["babygecko", id, "levels", tf], queryFn: () => api<{ finding: Finding; statements: BgStatement[] }>(`/api/v1/intelligence/babygecko/${id}/levels?tf=${encodeURIComponent(tf)}`), staleTime: 120_000, retry: 1 });
/** Levels finding + statements for a timeframe: "1D" from the Levels tab, intraday from the levels route. */
export async function levelsFor(qc: QueryClient, id: string, tf: string): Promise<{ finding: Finding | undefined; statements: BgStatement[] }> {
  if (tf === "1D") {
    const d = (await qc.fetchQuery(tabQuery(id, "levels"))).data;
    return { finding: d.findings.find((x) => x.kind === "technicals.levels"), statements: d.statements.filter((x) => x.kind === "technicals.levels") };
  }
  return (await qc.fetchQuery(intradayLevelsQuery(id, tf))).data;
}
export const rwaQuery = { queryKey: ["rwa-intel"], queryFn: () => api<{ assets: RwaIntelAsset[]; fetchedAt: number; feedsGeneratedAt: string }>("/api/v1/rwa/intelligence"), staleTime: 120_000 };

const IST = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
export const when = (iso: string | number | null | undefined) => { const t = typeof iso === "number" ? iso : iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? `${IST.format(new Date(t))} IST` : "time not reported"; };
export const PROVIDER: Record<string, string> = { coingecko: "CoinGecko", geckoterminal: "GeckoTerminal (CoinGecko)", "pyth-hermes": "Pyth", "solana-rpc": "Solana RPC", hyperliquid: "Hyperliquid", jupiter: "Jupiter", axior: "AXIOR", drift: "Drift" };

export interface LevelZone { low: number; high: number; touches: number; distancePct: number; inZone: boolean }
export interface LevelsV { close: number; supports: LevelZone[]; resistances: LevelZone[]; breakout: { trigger: number } | null; invalidation: { trigger: number } | null }

/** Tokenized-equity facts from AXIOR's RWA intelligence (issuer registry, Pyth, Token-2022 mint, Jupiter Lend/Kamino) as rule-based statements. */
export function rwaStatements(d: { assets: RwaIntelAsset[]; fetchedAt: number } | undefined, assetId: string): { statements: BgStatement[]; events: BgEvent[]; sessionOpen: boolean | null } {
  const x = d?.assets.find((r) => r.assetId === assetId);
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
}

/** Same query key and payload as the terminal chart, so BabyGecko computes on exactly the candles the user sees. */
export interface ChartCandles { coinId: string; days: number; granularity: string; unavailable?: string; candles: { time: number; open: number; high: number; low: number; close: number }[] }
export const chartUrl = (coinId: string, days: number, hourly = false) => (hourly ? `/api/v1/charts/${coinId}?interval=1h` : `/api/v1/charts/${coinId}?days=${days}`);
export const chartQuery = (coinId: string, days: number, hourly = false) => ({ queryKey: ["chart", coinId, days, hourly], queryFn: () => api<ChartCandles>(chartUrl(coinId, days, hourly)), staleTime: 60_000 });

/** Fibonacci on the chart's own CoinGecko candles for a timeframe in CHART_INTERVALS. */
export async function fibFor(qc: QueryClient, assetId: string, timeframe: string): Promise<{ fib: FibResult; fetchedAt: number; granularity: string } | { error: string }> {
  const a = ASSETS.find((x) => x.id === assetId);
  const m = CHART_INTERVALS[timeframe];
  if (!a?.coingeckoId) return { error: "no CoinGecko chart for this asset" };
  if (!m) return { error: `${timeframe} candles are not available on the chart` };
  const r = await qc.fetchQuery(chartQuery(a.coingeckoId, m.days, !!m.hourly));
  if (!r.data.candles.length) return { error: r.data.unavailable ?? `no ${timeframe} candles` };
  return { fib: fibRetracement(r.data.candles), fetchedAt: r.meta.fetchedAt, granularity: r.data.granularity };
}
