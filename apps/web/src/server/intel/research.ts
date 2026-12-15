import { researchFeeds } from "../pool-research";
import "server-only";
import { byId, ISSUERS, type AssetRecord } from "@axior/asset-registry";
import type { CgEnvelope } from "@axior/coingecko";
import {
  availabilityFromError, concentration, derivativesPositioning, dexLiquidity, fundamentals, hlCurrent, hlHistory, holderDeltas, holderGrowth, hyperliquidContexts, hyperliquidFundingHistory,
  HL_COIN, iso, parseTopHolders, parseTrades, poolActivity, rwaVenues, stablecoinPeg, supplyBreakdown, technicals, tokenSecurity, topTraders, tradeFlow, underlyingSummary, unavailable, venueTickers,
  coingeckoInsights, latestInsight, type LatestInsight, newsFeed, type Finding, type Holder, type SourceRef, RESEARCH_TABS, categoryOf, tabsFor, type ResearchTab,
} from "@axior/intelligence";
import { readAccounts } from "@axior/solana/read";
import { decodeMint } from "@axior/solana/token2022";
import { ctx } from "../context";

export const TABS = RESEARCH_TABS;
export type Tab = ResearchTab;
export { categoryOf, tabsFor };
const P1 = { priority: "P1" as const };
const WSOL_MINT = "So11111111111111111111111111111111111111112";

const cgSrc = (e: CgEnvelope<unknown>, provider: SourceRef["provider"] = "coingecko"): SourceRef => ({ provider, endpoint: e.endpoint, fetchedAt: iso(e.fetchedAt) });
const gt = (e: CgEnvelope<unknown>) => cgSrc(e, "geckoterminal");

/** Run one input; a provider failure becomes an explicit availability finding instead of an exception. */
async function safe(kind: string, subject: string, title: string, method: string, fn: () => Promise<Finding | Finding[]>): Promise<Finding[]> {
  try { const r = await fn(); return Array.isArray(r) ? r : [r]; }
  catch (e) { const a = availabilityFromError(e); return [unavailable(kind, subject, title, a.availability, method, a.reason)]; }
}
const once = <T>(f: () => Promise<T>) => { let p: Promise<T> | null = null; return () => (p ??= f()); };

export async function researchTab(assetId: string, tab: Tab): Promise<{ asset: AssetRecord; category: ReturnType<typeof categoryOf>; tabs: Tab[]; tab: Tab; findings: Finding[]; latestInsight?: LatestInsight; generatedAt: string }> {
  const a = byId(assetId);
  if (!a) throw Object.assign(new Error(`Unknown asset ${assetId}`), { status: 404 });
  const tabs = tabsFor(a);
  if (!tabs.includes(tab)) throw Object.assign(new Error(`Tab ${tab} is not applicable to ${a.symbol}`), { status: 400 });
  const { cg, cgi } = ctx();
  const s = a.id, cat = categoryOf(a), cgId = a.coingeckoId;
  const network = researchFeeds({cg,cgi}).cgi;
  const pools = once(() => network.tokenPools("solana", a.mint, P1));
  const info = once(() => network.tokenInfo("solana", a.mint, P1));
  const holders = once(() => cgi.topHolders("solana", a.mint, 40, P1));
  const noCg = (kind: string, title: string) => [unavailable(kind, s, title, "ASSET_UNSUPPORTED", "CoinGecko coin id", "This asset has no CoinGecko coin id in the verified registry.")];
  // Native SOL lives in system accounts; the registry mint is wrapped SOL, whose token-account holders are not SOL holders.
  const wrappedNative = a.mint === WSOL_MINT;
  const naHolders = (kind: string, title: string) => Promise.resolve([unavailable(kind, s, title, "NOT_APPLICABLE", "holder data", "Native SOL is held in system accounts; wrapped-SOL token-account holders are not SOL holders, so holder metrics are not shown.")]);
  const out: Finding[] = [];
  // Same request and cache key as the News tab (coin_id, per_page 10; 10-minute TTL), so Overview adds no polling.
  const insightsOf = (id: string) => safe("context.insights", s, "CoinGecko Insights", "/insights", async () => { const e = await cgi.insights({ coin_id: id, per_page: 10 }, P1); return coingeckoInsights(s, e.data, cgSrc(e)); });
  let insight: Finding | undefined;
  const add = async (p: Promise<Finding[]>) => { out.push(...(await p)); };

  switch (tab) {
    case "overview": {
      await Promise.all([
        (cgId ? insightsOf(cgId) : Promise.resolve(noCg("context.insights", "CoinGecko Insights"))).then((r) => { insight = r[0]; }),
        cgId ? add(safe(cat === "stablecoin" ? "stablecoin.peg" : "fundamentals.snapshot", s, cat === "stablecoin" ? "Peg deviation" : "Market fundamentals", "/coins/{id}", async () => { const e = await cgi.coinFull(cgId, P1); return cat === "stablecoin" ? stablecoinPeg(s, e.data, cgSrc(e)) : fundamentals(s, e.data, cgSrc(e)); })) : Promise.resolve(out.push(...noCg("fundamentals.snapshot", "Market fundamentals"))),
        add(safe("liquidity.dex", s, "DEX liquidity", "token pools", async () => { const e = await pools(); return dexLiquidity(s, e.data, gt(e)); })),
        add(wrappedNative ? naHolders("holders.growth", "Holder count history") : safe("holders.growth", s, "Holder count history", "holders chart", async () => { const e = await cgi.holdersChart("solana", a.mint, 30, P1); return holderGrowth(s, e.data, gt(e)); })),
      ]);
      break;
    }
    case "fundamentals": {
      if (!cgId) { out.push(...noCg("fundamentals.snapshot", "Market fundamentals")); break; }
      await Promise.all([
        add(safe("fundamentals.snapshot", s, "Market fundamentals", "/coins/{id}", async () => { const e = await cgi.coinFull(cgId, P1); return fundamentals(s, e.data, cgSrc(e)); })),
        add(safe("fundamentals.supply", s, "Supply breakdown", "/coins/{id}/supply_breakdown", async () => { const e = await cgi.supplyBreakdown(cgId, P1); return supplyBreakdown(s, e.data, cgSrc(e)); })),
      ]);
      break;
    }
    case "technicals": {
      if (!cgId) { out.push(...noCg("technicals.daily", "Technical state (daily)")); break; }
      // `to` floored to the hour so every request in that hour shares one cache key (OHLC range TTL 30 min).
      const to = Math.floor(Date.now() / 3600_000) * 3600, from = to - 358 * 86400;
      await add(safe("technicals.daily", s, "Technical state (daily)", "OHLC", async () => {
        // CoinGecko caps daily OHLC range at 180 days per request (observed 2026-12-05): two windows give the 200+ bars SMA200 needs.
        try {
          const mid = to - 179 * 86400; // each window ≤ 179 days (observed 2026-12-08: 185-day window → 400)
          const [older, recent] = await Promise.all([cgi.coinOhlcRange(cgId, from, mid, "daily", P1), cgi.coinOhlcRange(cgId, mid, to, "daily", P1)]);
          const seen = new Set<number>();
          const rows = [...(older.data as number[][]), ...(recent.data as number[][])].filter((r) => (seen.has(r[0]!) ? false : (seen.add(r[0]!), true)));
          return technicals(s, rows as never, cgSrc(recent), { tokenizedEquity: cat === "tokenized_equity" });
        }
        catch (err) {
          if (availabilityFromError(err).availability !== "ENTITLEMENT_DENIED") throw err;
          const e = await cg.coinMarketChart(cgId, 365);
          const rows = ((e.data as { prices: [number, number][] }).prices ?? []).map(([t, p]) => [t, p, p, p, p] as [number, number, number, number, number]);
          return technicals(s, rows, cgSrc(e), { tokenizedEquity: cat === "tokenized_equity", closesOnly: true });
        }
      }));
      break;
    }
    case "onchain": {
      await Promise.all([
        add(safe("onchain.flow", s, "Recent on-chain flow", "token trades", async () => { const e = await cgi.tokenTrades("solana", a.mint, undefined, P1); return tradeFlow(s, parseTrades(e.data), gt(e)); })),
        add(safe("onchain.pool_activity", s, "24h pool activity", "token pools", async () => { const e = await pools(); return poolActivity(s, (e.data as { data: unknown[] }).data ?? [], gt(e)); })),
      ]);
      break;
    }
    case "holders": {
      let current: { holders: Holder[]; updatedAt: string | null } | null = null;
      await Promise.all([
        add(wrappedNative ? naHolders("holders.concentration", "Holder concentration") : safe("holders.concentration", s, "Holder concentration", "top holders + token info", async () => {
          const [h, i] = await Promise.allSettled([holders(), info()]);
          if (h.status === "rejected" && i.status === "rejected") throw h.reason;
          current = h.status === "fulfilled" ? parseTopHolders(h.value.data) : null;
          const srcs = [h, i].filter((x) => x.status === "fulfilled").map((x) => gt((x as PromiseFulfilledResult<CgEnvelope<unknown>>).value));
          return concentration(s, current, i.status === "fulfilled" ? i.value.data : null, srcs);
        })),
        add(wrappedNative ? naHolders("holders.growth", "Holder count history") : safe("holders.growth", s, "Holder count history", "holders chart", async () => { const e = await cgi.holdersChart("solana", a.mint, "max", P1); return holderGrowth(s, e.data, gt(e)); })),
        add(safe("smart.top_traders", s, "Top traders (CoinGecko)", "top traders", async () => { const e = await cgi.topTraders("solana", a.mint, 20, P1); return topTraders(s, e.data, gt(e)); })),
      ]);
      const cur = current as { holders: Holder[]; updatedAt: string | null } | null;
      if (cur?.holders.length) out.push(await topHolderDeltas(s, cur));
      break;
    }
    case "derivatives": {
      const hlCoin = HL_COIN[a.id];
      await Promise.all([
        add(safe("derivatives.positioning", s, "Perpetuals positioning (cross-venue)", "/derivatives", async () => { const e = await cg.derivatives(); return derivativesPositioning(s, e.data as never, { coinId: cgId, indexId: a.symbol.replace(/x$/i, "") }, cgSrc(e)); })),
        add(safe("derivatives.underlying", s, "Derivatives summary (all venues)", "/derivatives/underlyings", async () => {
          const rwa = cat === "tokenized_equity";
          const id = rwa ? a.coingeckoRwaId! : cgId!;
          const e = await cgi.derivativesUnderlyings(rwa ? { rwa_ids: id, underlying_type: "rwa" } : { coin_ids: id, underlying_type: "coin" }, P1);
          return underlyingSummary(s, e.data as never, id, cgSrc(e));
        })),
        ...(hlCoin ? [
          add(safe("funding.hyperliquid.current", s, "Hyperliquid funding (current)", "Hyperliquid", async () => { const c = await hyperliquidContexts(); return hlCurrent(s, c.assets.find((x) => x.coin === hlCoin), iso(c.at)!); })),
          add(safe("funding.hyperliquid.history", s, "Hyperliquid funding history", "Hyperliquid", async () => { const pts = await hyperliquidFundingHistory(hlCoin, Date.now() - 30 * 86400_000); return hlHistory(s, hlCoin, pts, new Date().toISOString()); })),
        ] : [Promise.resolve(void out.push(unavailable("funding.hyperliquid.current", s, "Hyperliquid funding", "ASSET_UNSUPPORTED", "Hyperliquid perp list", "No Hyperliquid perpetual mapped for this asset.")))]),
      ]);
      break;
    }
    case "risk": {
      await add(safe("risk.token_security", s, "Token security", "mint + CoinGecko", async () => {
        const fetchedAt = new Date().toISOString();
        const [acc, i, h, p] = await Promise.allSettled([readAccounts(ctx().rpcUrl, [a.mint]), info(), holders(), pools()]);
        const raw = acc.status === "fulfilled" ? acc.value[0] : null;
        let mint = null; try { mint = raw ? decodeMint(raw.data) : null; } catch { mint = null; }
        const top = h.status === "fulfilled" ? parseTopHolders(h.value.data) : null;
        const conc = i.status === "fulfilled" ? concentration(s, top, i.value.data, []) : null;
        const liq = p.status === "fulfilled" ? dexLiquidity(s, p.value.data, gt(p.value)) : null;
        const sources: SourceRef[] = [{ provider: "solana-rpc", endpoint: "getMultipleAccounts (mint)", fetchedAt }, ...(i.status === "fulfilled" ? [gt(i.value)] : [])];
        return tokenSecurity({ subject: s, asset: a, mint, mintOwner: raw?.owner ?? null, issuerName: a.issuerId ? ISSUERS[a.issuerId]?.legalName ?? null : null, cgInfo: i.status === "fulfilled" ? i.value.data : null, top10Pct: (conc?.value as { top10Pct?: number } | null)?.top10Pct ?? null, reserveUsd: (liq?.value as { totalReserveUsd?: number } | null)?.totalReserveUsd ?? null, sources });
      }));
      break;
    }
    case "venues": {
      await Promise.all([
        cat === "tokenized_equity" && a.coingeckoRwaId
          ? add(safe("rwa.venues", s, "Tokenized venues for this underlying", "/rwas/{id}/tickers", async () => { const e = await cgi.rwaTickers(a.coingeckoRwaId!, P1); return rwaVenues(s, e.data, cgSrc(e), cgId); }))
          : cgId ? add(safe("liquidity.venues", s, "Trading venues", "/coins/{id}/tickers", async () => { const e = await cgi.coinTickers(cgId, P1); return venueTickers(s, e.data, cgSrc(e)); })) : Promise.resolve(),
        add(safe("liquidity.dex", s, "DEX liquidity", "token pools", async () => { const e = await pools(); return dexLiquidity(s, e.data, gt(e)); })),
      ]);
      break;
    }
    case "news": {
      if (!cgId) { out.push(...noCg("context.news", "News")); break; }
      await Promise.all([
        add(insightsOf(cgId)),
        add(safe("context.news", s, "News", "/news", async () => { const e = await cgi.news({ coin_id: cgId, per_page: 15 }, P1); return newsFeed(s, e.data, cgSrc(e)); })),
      ]);
      break;
    }
  }
  return { asset: a, category: cat, tabs, tab, findings: out, ...(tab === "overview" ? { latestInsight: latestInsight(insight) } : {}), generatedAt: new Date().toISOString() };
}

/** Compare with the previous AXIOR snapshot of the top-holder list, then store today's (one per UTC day, investigated assets only). */
async function topHolderDeltas(subject: string, cur: { holders: Holder[]; updatedAt: string | null }): Promise<Finding> {
  const { stores } = ctx();
  const now = Date.now(), day = Math.floor(now / 86400_000) * 86400_000;
  const prevRows = await stores.obs.range<{ holders: Holder[] }>("top_holders", "coingecko", subject, 0, day - 1).catch(() => []);
  const prev = prevRows.length ? prevRows[prevRows.length - 1]! : null;
  await stores.obs.append([{ series: "top_holders", venue: "coingecko", subject, observedAt: day, value: { holders: cur.holders.map((h) => ({ ...h })) }, source: "/onchain/tokens/{address}/top_holders" }]).catch(() => 0);
  const source: SourceRef = { provider: "axior", endpoint: `observations top_holders (${stores.obs.kind})`, fetchedAt: new Date(now).toISOString() };
  const f = holderDeltas(subject, prev ? { at: new Date(prev.observedAt).toISOString(), holders: prev.value.holders } : null, { at: cur.updatedAt ?? new Date(now).toISOString(), holders: cur.holders }, source);
  if (!stores.obs.persistent && f.availability === "NOT_COLLECTED") f.caveats.push("Persistent storage is not configured on this deployment, so snapshots do not survive restarts.");
  return f;
}
