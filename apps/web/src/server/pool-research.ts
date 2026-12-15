import { CoinGeckoClient, CoinGeckoError, PoolListSchema, createEndpoints, createIntelEndpoints, type CgEndpoints, type CgEnvelope, type CgIntelEndpoints, type TokenInfo } from "@axior/coingecko";
import { toNum } from "@axior/intelligence";

/** CoinGecko’s public GeckoTerminal API uses the same Solana resources without /onchain.
 * Keep its cache, request budget and credentials separate from the paid CoinGecko API. */
type Feeds = { cg: CgEndpoints; cgi: CgIntelEndpoints };
let publicFeeds: Feeds | undefined;
export function researchFeeds(configured: Feeds): Feeds {
  if (configured.cg.client.config.plan !== "keyless") return configured;
  if (publicFeeds) return publicFeeds;
  const baseUrl = "https://api.geckoterminal.com/api/v2";
  // Public v2 advertises ~10 calls/minute with a one-minute upstream cache.
  // Share the budget across chart, tape and research. Leave room for fluctuations.
  const client = new CoinGeckoClient({ baseUrl, plan: "keyless", ratePerMinute: 9 }, {
    maxRetries: 0, timeoutMs: 6500, maxEntries: 100,
    fetch: (url, init) => {
      if (!url.startsWith(baseUrl + "/onchain/networks/solana/")) throw new Error("Unsupported GeckoTerminal resource");
      return fetch(url.replace(baseUrl + "/onchain/", baseUrl + "/"), { signal: init?.signal, headers: { accept: "application/json" } });
    },
  });
  return publicFeeds = { cg: createEndpoints(client), cgi: createIntelEndpoints(client) };
}

function positive(input: unknown) {
  const n = toNum(input);
  return n != null && n > 0 ? n : null;
}

function percentage(input: unknown) {
  const n = toNum(input);
  return n != null && n >= 0 && n <= 100 ? n : null;
}

export function tokenEvidence(env: CgEnvelope<TokenInfo>, mint: string) {
  const a = env.data.data.attributes;
  if (a.address !== mint) return null;
  const flag = a.is_honeypot;
  return {
    fetchedAt: env.fetchedAt, stale: env.cacheStatus === "STALE",
    score: percentage(a.gt_score), holders: a.holders?.count ?? null,
    top10: percentage(a.holders?.distribution_percentage?.top_10),
    holdersAt: a.holders?.last_updated ?? null,
    developerShare: percentage(a.developer_holding_percentage),
    honeypot: flag === "yes" || flag === true ? "Flagged" : flag === "no" || flag === false ? "No flag" : "Unknown",
  };
}

export function closedCandles(rows: number[][], periodMs: number, now: number) {
  const seen = new Set<number>();
  return rows.flatMap(([t, o, h, l, c, v]) => {
    if (t == null || o == null || h == null || l == null || c == null || v == null) return [];
    const start = t * 1000;
    if (!Number.isSafeInteger(t) || t <= 0 || start + periodMs > now || seen.has(t)) return [];
    if (![o, h, l, c].every((x) => Number.isFinite(x) && x > 0) || h < Math.max(o, c) || l > Math.min(o, c) || !Number.isFinite(v) || v < 0) return [];
    seen.add(t);
    return [{ t: start, o, h, l, c, v }];
  }).sort((a, b) => a.t - b.t);
}

/** Pool OHLCV defaults to the base token. Require exact, case-sensitive Solana identities before loading it. */
export async function researchPool(cg: CgEndpoints, cgi: CgIntelEndpoints, mint: string, requested: string, preferActive = false) {
  const path = "/onchain/networks/solana/pools/";
  const exact = requested !== "top";
  const env = exact
    ? await cg.client.get<{ data: unknown }>(path + encodeURIComponent(requested), {}, 60_000, "/onchain/networks/{network}/pools/{pool}")
    : await cgi.tokenPools("solana", mint, { priority: "P1" });
  const parsed = PoolListSchema.safeParse({ data: exact ? [env.data?.data] : env.data?.data });
  if (!parsed.success) throw new CoinGeckoError("Unexpected pool data", 502, "SCHEMA_MISMATCH", path);
  const matches = parsed.data.data.filter((row) =>
    row.relationships?.base_token?.data?.id === `solana_${mint}` &&
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(row.attributes.address) &&
    row.id === `solana_${row.attributes.address}` &&
    (!exact || row.attributes.address === requested));
  // Rank within CoinGecko's top pools only. Require both activity and reserves
  // so a burst of volume in a very shallow market cannot win on volume alone.
  const weight = ({attributes: a}: typeof matches[number]) =>
    Math.sqrt((positive(a.volume_usd?.h24) ?? 0) * (positive(a.reserve_in_usd) ?? 0));
  const p = preferActive && !exact ? matches.sort((a,b) => weight(b)-weight(a))[0] : matches[0];
  if (!p) return null;
  const a = p.attributes;
  const dex = p.relationships?.dex?.data?.id ?? "Unknown";
  const tracked = dex === "pumpswap" || dex === "meteora-damm-v2";
  const eventsUnavailable = !tracked ? "CoinGecko tracks Solana liquidity events on PumpSwap and Meteora DAMM v2 only."
    : env.plan !== "pro" ? "Liquidity events require CoinGecko Analyst or higher." : null;
  return {
    address: a.address, mint, dex, name: a.name, eventsUnavailable, provider: env.plan === "keyless" ? "GeckoTerminal" : "CoinGecko",
    quoteMint: p.relationships?.quote_token?.data?.id?.replace(/^solana_/, "") ?? null,
    fetchedAt: env.fetchedAt, stale: env.cacheStatus === "STALE",
    price: positive(a.base_token_price_usd), quotePrice: positive(a.quote_token_price_usd),
    reserve: toNum(a.reserve_in_usd), volume: toNum(a.volume_usd?.h24),
    change: toNum(a.price_change_percentage?.h24),
    buys: a.transactions?.h24?.buys ?? null, sells: a.transactions?.h24?.sells ?? null,
    created: a.pool_created_at ?? null,
  };
}

export type ResearchPool = NonNullable<Awaited<ReturnType<typeof researchPool>>>;
export type ActivityKind = "trades" | "liquidity";

interface ActivityEntry {
  id?: string;
  attributes: {
    kind: string; block_timestamp: string; tx_hash: string; volume_in_usd?: string | number | null;
    pool_address?: unknown; is_anomalous?: unknown; base_token_address?: unknown;
    from_token_address?: unknown; to_token_address?: unknown;
  };
}

/** Preserve unknown sizes. Never represent an empty/unsupported feed as zero activity. */
export function poolActivity(rows: ActivityEntry[], pool: Pick<ResearchPool, "address" | "mint">, feed: ActivityKind) {
  const valid = rows.flatMap(({ attributes: a, id }) => {
    const time = Date.parse(a.block_timestamp);
    if (!Number.isFinite(time) || (a.pool_address && a.pool_address !== pool.address)) return [];
    if (feed === "trades") {
      if (a.kind !== "buy" && a.kind !== "sell") return [];
      const base = a.kind === "buy" ? a.to_token_address : a.from_token_address;
      if (base && base !== pool.mint) return [];
    } else if ((a.kind !== "add" && a.kind !== "remove") || (a.base_token_address && a.base_token_address !== pool.mint)) return [];
    return [{ time, id: id ?? a.tx_hash, kind: a.kind, amount: toNum(a.volume_in_usd), anomalous: a.is_anomalous === true,
      tx: /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(a.tx_hash) ? a.tx_hash : null }];
  }).sort((a, b) => b.time - a.time);
  return { rows: valid.slice(0, 12), count: valid.length, skipped: rows.length - valid.length };
}
