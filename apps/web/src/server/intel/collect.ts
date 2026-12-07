import "server-only";
import { verifiedAssets } from "@axior/asset-registry";
import { HL_COIN, hyperliquidContexts, parseTopHolders, toNum, type Observation } from "@axior/intelligence";
import { decodeCustody, hourlyBorrowRate, custodyUtilization, JLP_ASSETS, USDC_CUSTODY } from "@axior/perps";
import { readAccounts } from "@axior/solana/read";
import { ctx } from "../context";

export interface CollectReport { startedAt: string; finishedAt: string; persistent: boolean; jobs: { job: string; ok: boolean; rows: number; error?: string; calls?: number }[] }

/**
 * Daily snapshot collection (Vercel Cron, owner brief §7). Scope = verified registry assets only, never "every asset".
 * Writes one observation per (series, venue, subject, UTC day). CoinGecko calls run at P2 so the credit gate can defer them.
 */
export async function collectSnapshots(): Promise<CollectReport> {
  const { stores, cgi, cg } = ctx();
  const startedAt = new Date().toISOString();
  const day = Math.floor(Date.now() / 86400_000) * 86400_000;
  const jobs: CollectReport["jobs"] = [];
  const run = async (job: string, fn: () => Promise<{ obs: Observation[]; calls?: number }>) => {
    try { const r = await fn(); const n = await stores.obs.append(r.obs); jobs.push({ job, ok: true, rows: n, calls: r.calls }); }
    catch (e) { jobs.push({ job, ok: false, rows: 0, error: e instanceof Error ? e.message.slice(0, 200) : String(e) }); }
  };
  const assets = verifiedAssets();
  const P2 = { priority: "P2" as const };

  await run("hyperliquid perp contexts (funding + OI)", async () => {
    const c = await hyperliquidContexts();
    const want = new Set(Object.values(HL_COIN));
    return { obs: c.assets.filter((a) => want.has(a.coin)).map((a) => ({ series: "perp_ctx", venue: "hyperliquid", subject: a.coin, observedAt: Math.floor(c.at / 3600_000) * 3600_000, value: { ...a }, source: "hyperliquid:/info metaAndAssetCtxs" })) };
  });
  await run("jupiter perps borrow rates", async () => {
    const keys = [...JLP_ASSETS.map((a) => a.custody), USDC_CUSTODY];
    const accs = await readAccounts(ctx().rpcUrl, keys);
    const labels = [...JLP_ASSETS.map((a) => a.asset), "USDC"];
    const obs: Observation[] = [];
    accs.forEach((acc, i) => { if (!acc) return; const c = decodeCustody(acc.data); obs.push({ series: "borrow_rate", venue: "jupiter-perps", subject: labels[i]!, observedAt: Math.floor(Date.now() / 3600_000) * 3600_000, value: { hourlyRate: hourlyBorrowRate(c).toString(10), utilization: custodyUtilization(c).toString(6) }, source: "solana-rpc:custody account" }); });
    return { obs };
  });
  await run("coingecko derivatives OI (underlyings)", async () => {
    const ids = assets.map((a) => a.coingeckoId).filter(Boolean).join(",");
    const e = await cgi.derivativesUnderlyings({ coin_ids: ids, underlying_type: "coin" }, P2);
    return { calls: 1, obs: (e.data as any[]).map((u) => ({ series: "oi", venue: "coingecko-aggregate", subject: String(u.id), observedAt: day, value: { openInterestUsd: toNum(u.open_interest), fundingRate: toNum(u.funding_rate), volume24hUsd: toNum(u.total_volume) }, source: "coingecko:/derivatives/underlyings" })) };
  });
  await run("coingecko supply snapshots", async () => {
    const ids = [...new Set(assets.map((a) => a.coingeckoId).filter(Boolean))] as string[];
    const e = await cg.coinsMarkets({ ids: ids.join(","), per_page: 250 });
    return { calls: 1, obs: (e.data as any[]).map((c) => ({ series: "supply", venue: "coingecko", subject: String(c.id), observedAt: day, value: { circulating: toNum(c.circulating_supply), total: toNum(c.total_supply), max: toNum(c.max_supply), marketCapUsd: toNum(c.market_cap), priceUsd: toNum(c.current_price) }, source: "coingecko:/coins/markets" })) };
  });
  await run("dex liquidity + top holders (registry tokens)", async () => {
    const obs: Observation[] = []; let calls = 0;
    for (const a of assets) {
      const wrappedNative = a.mint === "So11111111111111111111111111111111111111112"; // wSOL holders are not SOL holders
      const [p, h] = await Promise.allSettled([cgi.tokenPools("solana", a.mint, P2), wrappedNative ? Promise.reject(new Error("n/a")) : cgi.topHolders("solana", a.mint, 40, P2)]);
      calls += wrappedNative ? 1 : 2;
      if (p.status === "fulfilled") {
        const pools = ((p.value.data as any).data ?? []) as any[];
        const reserve = pools.reduce((s, x) => s + (toNum(x.attributes?.reserve_in_usd) ?? 0), 0);
        const vol = pools.reduce((s, x) => s + (toNum(x.attributes?.volume_usd?.h24) ?? 0), 0);
        obs.push({ series: "dex_liquidity", venue: "geckoterminal", subject: a.id, observedAt: day, value: { reserveUsd: reserve, volume24hUsd: vol, pools: pools.length }, source: "coingecko:/onchain/tokens/{address}/pools" });
      }
      if (h.status === "fulfilled") obs.push({ series: "top_holders", venue: "coingecko", subject: a.id, observedAt: day, value: { holders: parseTopHolders(h.value.data).holders }, source: "coingecko:/onchain/tokens/{address}/top_holders" });
    }
    return { obs, calls };
  });
  return { startedAt, finishedAt: new Date().toISOString(), persistent: stores.obs.persistent, jobs };
}
