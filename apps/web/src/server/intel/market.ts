import "server-only";
import { verifiedAssets } from "@axior/asset-registry";
import type { CgEnvelope } from "@axior/coingecko";
import {
  availabilityFromError, baselineFromChart, categoryOf, evaluateRadar, fearGreed, gainersLosers, globalMarket, HL_COIN, hyperliquidContexts, hyperliquidFundingHistory, iso, onchainCategories,
  sectorRotation, toNum, trendingAssets, unavailable, type Finding, type RadarConfig, type RadarInputs, type SourceRef,
} from "@axior/intelligence";
import { decodeCustody, hourlyBorrowRate, JLP_ASSETS, USDC_CUSTODY } from "@axior/perps";
import { readAccounts } from "@axior/solana/read";
import { ctx } from "../context";

const cgSrc = (e: CgEnvelope<unknown>, provider: SourceRef["provider"] = "coingecko"): SourceRef => ({ provider, endpoint: e.endpoint, fetchedAt: iso(e.fetchedAt) });
async function safe(kind: string, title: string, fn: () => Promise<Finding>): Promise<Finding> {
  try { return await fn(); } catch (e) { const a = availabilityFromError(e); return unavailable(kind, "market", title, a.availability, kind, a.reason); }
}
const P1 = { priority: "P1" as const }, P2 = { priority: "P2" as const };
const WSOL_MINT = "So11111111111111111111111111111111111111112";

/** Market context for /intelligence: breadth, sentiment, sectors, trending, on-chain categories, movers (≈ 6 calls, long TTLs). */
export async function marketContext(): Promise<Finding[]> {
  const { cg, cgi, env } = ctx();
  const solanaIds = new Set(verifiedAssets().map((a) => a.coingeckoId).filter(Boolean) as string[]);
  // Public API (no key): 2 calls only, so page views never exhaust the shared public rate limit.
  if (!env.COINGECKO_API_KEY) {
    const off = (kind: string, title: string) => unavailable(kind, "market", title, "NOT_CONFIGURED", "CoinGecko", "Needs a CoinGecko API key on this deployment (kept off on the public API to stay within its rate limit).");
    const [g1, t1] = await Promise.all([
      safe("context.global", "Crypto market", async () => { const e = await cgi.global(P1); return globalMarket(e.data, cgSrc(e)); }),
      safe("context.trending", "Trending on CoinGecko", async () => { const e = await cg.trending(); return trendingAssets(e.data, cgSrc(e), solanaIds); }),
    ]);
    return [g1, off("context.fear_greed", "Fear & Greed"), off("context.sectors", "Sector rotation (24h)"), t1, off("context.onchain_categories", "On-chain categories"), off("context.movers", "Biggest movers (24h)")];
  }
  return Promise.all([
    safe("context.global", "Crypto market", async () => { const e = await cgi.global(P1); return globalMarket(e.data, cgSrc(e)); }),
    safe("context.fear_greed", "Fear & Greed", async () => { const e = await cgi.fearGreed("90", P1); return fearGreed(e.data, cgSrc(e)); }),
    safe("context.sectors", "Sector rotation (24h)", async () => { const e = await cg.categories(); return sectorRotation(e.data as never, cgSrc(e)); }),
    safe("context.trending", "Trending on CoinGecko", async () => { const e = await cg.trending(); return trendingAssets(e.data, cgSrc(e), solanaIds); }),
    safe("context.onchain_categories", "On-chain categories", async () => { const e = await cgi.onchainCategories(P1); return onchainCategories(e.data, cgSrc(e, "geckoterminal")); }),
    safe("context.movers", "Biggest movers (24h)", async () => { const e = await cgi.topGainersLosers("24h", P1); return gainersLosers(e.data, cgSrc(e)); }),
  ]);
}

const g = globalThis as unknown as { __axiorBaselines?: Map<string, { at: number; v: ReturnType<typeof baselineFromChart> }>; __axiorRadar?: Map<string, { at: number; v: Awaited<ReturnType<typeof runRadar>> }> };
const BASELINE_TTL = 6 * 3600_000;
const RADAR_TTL = 60_000;

/**
 * Radar inputs. Registry-wide rules use 1 markets call + cached 30-day baselines (6 h TTL) + 1 OI call + 1 derivatives call + free
 * Hyperliquid data. Per-asset rules (holders, flow, RWA divergence) run only for `scope` (held / watched / investigated, max 8).
 */
export async function runRadar(scopeIds: string[], cfg: RadarConfig): Promise<{ alerts: Finding[]; coverage: ReturnType<typeof evaluateRadar>["coverage"]; scope: string[]; at: string; errors: string[]; limited?: string }> {
  const { cg, cgi, stores, env } = ctx();
  // Keyless (public API, e.g. previews without a key): a smaller scope and sequential calls, so the radar never bursts into rate limits.
  const keyless = !env.COINGECKO_API_KEY;
  const cacheKey = JSON.stringify([[...new Set(scopeIds)].sort(), cfg]);
  g.__axiorRadar ??= new Map();
  const cached = g.__axiorRadar.get(cacheKey);
  if (cached && Date.now() - cached.at < RADAR_TTL) return cached.v;
  const at = new Date().toISOString();
  const errors: string[] = [];
  const assets = verifiedAssets();
  const scope = [...new Set(scopeIds)].filter((id) => assets.some((a) => a.id === id)).slice(0, keyless ? 3 : 8);
  const byCg = new Map(assets.filter((a) => a.coingeckoId).map((a) => [a.coingeckoId!, a]));
  const inp: RadarInputs = { at, markets: [], baselines: {}, holders: {}, pools: {}, liquidity: {}, oi: {}, fundingVenues: {}, hlFunding: {}, rwa: {}, borrow: {}, sources: {}, subjectSources: {}, persistent: stores.obs.persistent };
  const note = (where: string, e: unknown) => errors.push(`${where}: ${availabilityFromError(e).availability}`);

  try {
    const e = await cg.coinsMarkets({ ids: [...byCg.keys()].join(","), per_page: 250 });
    const s = [cgSrc(e)];
    for (const c of e.data as any[]) { const a = byCg.get(c.id); if (!a) continue; inp.markets.push({ assetId: a.id, symbol: a.symbol, category: categoryOf(a), priceUsd: toNum(c.current_price), change24hPct: toNum(c.price_change_percentage_24h), volume24hUsd: toNum(c.total_volume) }); }
    inp.sources.abnormal_volume = s; inp.sources.price_move = s; inp.sources.stablecoin_deviation = s;
  } catch (e) { note("markets", e); }

  g.__axiorBaselines ??= new Map();
  // Baselines (one 31-day chart per asset, cached 6 h) only for the scope: held, watched and researched assets come first (brief §9).
  const baselineFor = async (mk: (typeof inp.markets)[number]) => {
    const a = assets.find((x) => x.id === mk.assetId)!;
    const hit = g.__axiorBaselines!.get(a.coingeckoId!);
    if (hit && Date.now() - hit.at < BASELINE_TTL) { inp.baselines[mk.assetId] = hit.v; return; }
    try { const e = await cg.coinMarketChart(a.coingeckoId!, 31); const v = baselineFromChart(e.data as never, Date.now()); g.__axiorBaselines!.set(a.coingeckoId!, { at: Date.now(), v }); inp.baselines[mk.assetId] = v; }
    catch (e) { note(`baseline ${a.id}`, e); }
  };
  const inScope = inp.markets.filter((mk) => mk.category !== "stablecoin" && scope.includes(mk.assetId));
  if (!keyless) await Promise.all(inScope.map(baselineFor));
  else errors.push("baselines, OI, cross-venue funding, holders, pools, RWA tickers: NOT_CONFIGURED (no CoinGecko key on this deployment)");

  if (!keyless) try {
    const ids = assets.filter((a) => categoryOf(a) === "crypto" && a.coingeckoId).map((a) => a.coingeckoId!).join(",");
    const e = await cgi.derivativesUnderlyings({ coin_ids: ids, underlying_type: "coin" }, P2);
    for (const u of e.data as any[]) { const a = byCg.get(u.id); if (a) inp.oi[a.id] = { change24hPct: toNum(u.open_interest_change_percentage_24h), openInterestUsd: toNum(u.open_interest) }; }
    inp.sources.oi_change = [cgSrc(e)];
  } catch (e) { note("oi", e); }

  if (!keyless) try {
    const e = await cg.derivatives();
    for (const t of e.data as any[]) {
      if (t.contract_type !== "perpetual") continue;
      const a = byCg.get(t.coin_id); if (!a) continue;
      (inp.fundingVenues[a.id] ??= []).push({ venue: String(t.market), rate: toNum(t.funding_rate), oiUsd: toNum(t.open_interest) });
    }
    inp.sources.funding_divergence = [cgSrc(e)];
  } catch (e) { note("derivatives", e); }

  await Promise.all(Object.entries(HL_COIN).filter(([id]) => assets.some((a) => a.id === id)).map(async ([id, coin]) => {
    try {
      const pts = await hyperliquidFundingHistory(coin, Date.now() - 7 * 86400_000);
      const last = pts[pts.length - 1]?.t ?? 0;
      const mean = (h: number) => { const w = pts.filter((p) => p.t > last - h * 3600_000); return w.length ? (w.reduce((s, p) => s + p.rate, 0) / w.length) * 8760 * 100 : null; };
      inp.hlFunding[id] = { apr24h: mean(24), apr7d: mean(24 * 7) };
    } catch (e) { note(`hyperliquid ${coin}`, e); }
  }));
  inp.sources.funding_shift = [{ provider: "hyperliquid", endpoint: "POST /info fundingHistory", fetchedAt: at }];

  if (!keyless) await Promise.all(scope.map(async (id) => {
    const a = assets.find((x) => x.id === id)!;
    const ss = (inp.subjectSources![id] ??= {});
    // Native SOL's registry mint is wrapped SOL: its token-account count is not a SOL holder count, so skip it.
    const wrappedNative = a.mint === WSOL_MINT;
    const [h, p] = await Promise.allSettled([wrappedNative ? Promise.reject(new Error("wrapped native")) : cgi.holdersChart("solana", a.mint, 30, P1), cgi.tokenPools("solana", a.mint, P1)]);
    if (wrappedNative) errors.push(`holders ${id}: NOT_APPLICABLE (wrapped SOL token accounts are not SOL holders)`);
    else if (h.status === "fulfilled") {
      const pts = ((h.value.data as any)?.data?.attributes?.token_holders_list ?? []).map((r: any) => [Date.parse(r[0]), Number(r[1])]).sort((x: number[], y: number[]) => x[0]! - y[0]!);
      const lastP = pts[pts.length - 1]; const prev = lastP ? [...pts].reverse().find((q: number[]) => q[0]! <= lastP[0] - 7 * 86400_000) : null;
      inp.holders[id] = { change7dPct: lastP && prev ? (lastP[1] / prev[1] - 1) * 100 : null };
      ss.holder_change = [cgSrc(h.value, "geckoterminal")];
    } else note(`holders ${id}`, h.reason);
    if (p.status === "fulfilled") {
      const pools = ((p.value.data as any).data ?? []) as any[];
      inp.pools[id] = { buys: pools.reduce((s, x) => s + (toNum(x.attributes?.transactions?.h24?.buys) ?? 0), 0), sells: pools.reduce((s, x) => s + (toNum(x.attributes?.transactions?.h24?.sells) ?? 0), 0) };
      const nowUsd = pools.reduce((s, x) => s + (toNum(x.attributes?.reserve_in_usd) ?? 0), 0);
      const prev = (await stores.obs.range<{ reserveUsd: number }>("dex_liquidity", "geckoterminal", id, 0, Date.now() - 12 * 3600_000).catch(() => [])).pop();
      inp.liquidity[id] = { nowUsd, prevUsd: prev?.value.reserveUsd ?? null, prevAt: prev ? new Date(prev.observedAt).toISOString() : null };
      ss.flow_imbalance = [cgSrc(p.value, "geckoterminal")]; ss.liquidity_drop = ss.flow_imbalance;
    } else note(`pools ${id}`, p.reason);
    if (categoryOf(a) === "tokenized_equity" && a.coingeckoRwaId && a.coingeckoId) {
      try {
        const e = await cgi.rwaTickers(a.coingeckoRwaId, P1);
        const byProduct = new Map<string, number[]>();
        for (const t of ((e.data as any).tickers ?? []) as any[]) { if (t.is_anomaly || t.is_stale) continue; const pz = toNum(t.converted_last?.usd); if (pz != null) (byProduct.get(t.coin_id) ?? byProduct.set(t.coin_id, []).get(t.coin_id)!).push(pz); }
        const med = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)]!;
        const mine = byProduct.get(a.coingeckoId); const others = [...byProduct.entries()].filter(([k]) => k !== a.coingeckoId).map(([, v]) => med(v));
        inp.rwa[id] = { divergenceBps: mine && others.length ? ((med(mine) / med(others) - 1) * 10_000) : null, products: byProduct.size };
        ss.rwa_divergence = [cgSrc(e)];
      } catch (e) { note(`rwa ${id}`, e); }
    }
  }));

  try {
    const keys = [...JLP_ASSETS.map((x) => x.custody), USDC_CUSTODY], labels = [...JLP_ASSETS.map((x) => x.asset), "USDC"];
    const accs = await readAccounts(ctx().rpcUrl, keys);
    await Promise.all(accs.map(async (acc, i) => {
      if (!acc) return;
      const now = Number(hourlyBorrowRate(decodeCustody(acc.data)).toString(10));
      const prev = (await stores.obs.range<{ hourlyRate: string }>("borrow_rate", "jupiter-perps", labels[i]!, 0, Date.now() - 12 * 3600_000).catch(() => [])).pop();
      inp.borrow[labels[i]!.toLowerCase()] = { now, prev: prev ? Number(prev.value.hourlyRate) : null, prevAt: prev ? new Date(prev.observedAt).toISOString() : null };
    }));
    inp.sources.borrow_rate_change = [{ provider: "solana-rpc", endpoint: "getMultipleAccounts (Jupiter Perps custodies)", fetchedAt: at }];
  } catch (e) { note("jupiter borrow", e); }

  const r = evaluateRadar(inp, cfg);
  const v = { ...r, scope, at, errors, ...(keyless ? { limited: "No CoinGecko key on this deployment: only stablecoin, Hyperliquid funding and Jupiter borrow-rate rules run (one CoinGecko call)." } : {}) };
  g.__axiorRadar.set(cacheKey, { at: Date.now(), v });
  if (g.__axiorRadar.size > 50) g.__axiorRadar.delete(g.__axiorRadar.keys().next().value!);
  return v;
}
