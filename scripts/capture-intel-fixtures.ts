/**
 * Captures sanitized CoinGecko fixtures for @axior/intelligence tests (one call each, P0, no retries beyond the client's).
 *   pnpm tsx scripts/capture-intel-fixtures.ts
 * Sanitizing: the API key is never in responses, but every file is scrubbed and asserted key-free anyway;
 * long arrays are truncated (see TRIM) so fixtures stay small. Addresses are public on-chain data.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CoinGeckoClient, createIntelEndpoints, createEndpoints, CoinGeckoError } from "../packages/coingecko/src/index";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = resolve(ROOT, "packages/intelligence/src/__fixtures__/cg");
function key(): string {
  if (process.env.COINGECKO_API_KEY) return process.env.COINGECKO_API_KEY.trim();
  for (const l of readFileSync(resolve(ROOT, "apps/web/.env.local"), "utf8").split(/\r?\n/)) { const m = l.match(/^\s*COINGECKO_API_KEY\s*=\s*(.*)$/); if (m?.[1]) return m[1].replace(/^['"]|['"]$/g, "").trim(); }
  throw new Error("no key");
}
const KEY = key();
const client = new CoinGeckoClient({ plan: "pro", baseUrl: "https://pro-api.coingecko.com/api/v3", apiKey: KEY, authHeader: "x-cg-pro-api-key", ratePerMinute: 60 }, { maxRetries: 0 });
const cg = createIntelEndpoints(client);
const base = createEndpoints(client);
const M = { bonk: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", wif: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", usdc: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", nvdax: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", sol: "So11111111111111111111111111111111111111112" };
const TRIM = 40;
function trim(v: unknown, depth = 0): unknown {
  if (Array.isArray(v)) { const keep = depth <= 2 && v.length > 0 && Array.isArray(v[0]) ? 400 : TRIM; return v.slice(0, keep).map((x) => trim(x, depth + 1)); }
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x, depth + 1)]));
  return v;
}
let calls = 0;
async function save(name: string, f: () => Promise<{ data: unknown; fetchedAt: number; endpoint: string }>) {
  calls++;
  try {
    const env = await f();
    write(name, { capturedAt: new Date(env.fetchedAt).toISOString(), endpoint: env.endpoint, data: trim(env.data) });
    return env.data;
  } catch (e) {
    const err = e instanceof CoinGeckoError ? { code: e.code, status: e.status, message: e.message } : { message: String(e) };
    write(name, { capturedAt: new Date().toISOString(), error: err });
    console.log(`${name}: ${err.message.slice(0, 120)}`);
    return null;
  }
}
function write(name: string, obj: unknown) {
  const s = JSON.stringify(obj, null, 1).split(KEY).join("[REDACTED]");
  if (s.includes(KEY)) throw new Error("redaction failed");
  writeFileSync(resolve(OUT, `${name}.json`), s + "\n");
}
async function main() {
  if (!existsSync(OUT)) mkdirSync(OUT, { recursive: true });
  const now = Math.floor(Date.now() / 1000);
  await save("coin-solana", () => cg.coinFull("solana"));
  await save("coin-nvidia-xstock", () => cg.coinFull("nvidia-xstock"));
  await save("coin-usd-coin", () => cg.coinFull("usd-coin"));
  await save("supply-solana", () => cg.supplyBreakdown("solana"));
  await save("tickers-bonk", () => cg.coinTickers("bonk"));
  await save("megafilter-coins", () => cg.coinsMegafilter({ order: "market_cap_desc" }));
  await save("gainers-losers", () => cg.topGainersLosers("24h"));
  await save("ohlc-range-solana-daily", () => cg.coinOhlcRange("solana", now - 90 * 86400, now, "daily"));
  await save("market-chart-solana-90", () => base.coinMarketChart("solana", 90));
  await save("markets-registry", () => base.coinsMarkets({ ids: "solana,bonk,dogwifcoin,jupiter-exchange-solana,nvidia-xstock,tesla-xstock,usd-coin,tether", price_change_percentage: "1h,24h,7d" }));
  await save("global", () => cg.global());
  await save("fear-greed-90", () => cg.fearGreed("90"));
  await save("news-solana", () => cg.news({ coin_id: "solana" }));
  await save("insights-solana", () => cg.insights({ coin_id: "solana" }));
  await save("insights-nvidia-xstock", () => cg.insights({ coin_id: "nvidia-xstock" }));
  await save("token-info-bonk", () => cg.tokenInfo("solana", M.bonk));
  await save("token-info-nvdax", () => cg.tokenInfo("solana", M.nvdax));
  await save("token-info-usdc", () => cg.tokenInfo("solana", M.usdc));
  await save("token-pools-bonk", () => cg.tokenPools("solana", M.bonk));
  await save("token-pools-nvdax", () => cg.tokenPools("solana", M.nvdax));
  await save("token-pools-usdc", () => cg.tokenPools("solana", M.usdc));
  await save("token-trades-bonk", () => cg.tokenTrades("solana", M.bonk));
  await save("token-trades-nvdax", () => cg.tokenTrades("solana", M.nvdax));
  await save("top-traders-wif", () => cg.topTraders("solana", M.wif, 20));
  const tt = (await save("top-traders-nvdax", () => cg.topTraders("solana", M.nvdax, 20))) as { data?: { attributes?: { traders?: { address: string }[] } } } | null;
  await save("top-traders-bonk", () => cg.topTraders("solana", M.bonk, 20));
  await save("top-holders-bonk", () => cg.topHolders("solana", M.bonk, 40));
  await save("top-holders-nvdax", () => cg.topHolders("solana", M.nvdax, 40));
  await save("holders-chart-bonk", () => cg.holdersChart("solana", M.bonk, 30));
  await save("holders-chart-nvdax", () => cg.holdersChart("solana", M.nvdax, 30));
  await save("token-ohlcv-bonk-day", () => cg.tokenOhlcv("solana", M.bonk, "day", 60));
  await save("trending-search-pools", () => cg.trendingSearchPools());
  await save("onchain-categories", () => cg.onchainCategories());
  await save("megafilter-pools", () => cg.poolsMegafilter({ checks: "good_gt_score", sort: "h24_volume_usd_desc" }));
  await save("categories", () => base.categories());
  await save("trending", () => base.trending());
  await save("underlyings-coins", () => cg.derivativesUnderlyings({ coin_ids: "bitcoin,solana,ethereum" }));
  await save("underlyings-rwa", () => cg.derivativesUnderlyings({ underlying_type: "rwa", per_page: 20 }));
  await save("derivatives", () => base.derivatives());
  await save("rwa-tickers-nvidia", () => cg.rwaTickers("nvidia"));
  await save("rwa-chart-nvidia", () => cg.rwaChart("nvidia", 30));
  await save("rwa-issuer-xstocks", () => cg.rwaIssuer("xstocks-ecosystem"));
  const wallet = tt?.data?.attributes?.traders?.[0]?.address;
  if (wallet) {
    await save("wallet-balances", () => cg.walletBalances(wallet));
    await save("wallet-pnl", () => cg.walletPnl(wallet));
    await save("wallet-trades", () => cg.walletTrades("solana", wallet));
    await save("wallet-transfers", () => cg.walletTransfers("solana", wallet));
  }
  const dex = (await client.get<{ data: { attributes: { address: string } }[] }>("/onchain/networks/solana/dexes/meteora-damm-v2/pools", { page: 1 }, 60_000)).data.data[0]?.attributes.address; calls++;
  if (dex) await save("liquidity-events-meteora", () => cg.liquidityEvents("solana", dex));
  await save("liquidity-events-unknown-pool", () => cg.liquidityEvents("solana", "unknown-pool-check"));
  console.log(JSON.stringify({ calls }));
}
main().catch((e) => { console.error(String(e).split(KEY).join("[REDACTED]")); process.exit(1); });
