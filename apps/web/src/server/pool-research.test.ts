import { describe, expect, it, vi } from "vitest";
import { CoinGeckoClient, createEndpoints, createIntelEndpoints, TokenInfoSchema } from "@axior/coingecko";
import { USDC_MINT, SOL_MINT } from "@axior/asset-registry";
import info from "../../../../packages/intelligence/src/__fixtures__/cg/token-info-bonk.json";
import pools from "../../../../packages/intelligence/src/__fixtures__/cg/token-pools-bonk.json";
import removals from "../../../../packages/intelligence/src/__fixtures__/cg/liquidity-events-meteora.json";
import { closedCandles, poolActivity, researchFeeds, researchPool, tokenEvidence } from "./pool-research";
import { poolQuote } from "../components/research/pool-quote";

const mint = info.data.data.attributes.address;
const pool = pools.data.data[0]!;
const addr = pool.attributes.address;
const quoteTime = Date.parse(pools.capturedAt);

function providers(payload: unknown) {
  const request = vi.fn(async () => new Response(JSON.stringify(payload)));
  const client = new CoinGeckoClient({ plan: "pro", baseUrl: "https://example.invalid", ratePerMinute: 5 }, {
    now: () => quoteTime, fetch: request,
  });
  return { cg: createEndpoints(client), cgi: createIntelEndpoints(client), request };
}

describe("CoinGecko long-tail research", () => {
  it("prefers a liquid, active chart venue only among verified base-mint pools", async () => {
    const alternative = { ...pool, id: "solana_"+USDC_MINT, attributes:{...pool.attributes,address:USDC_MINT,reserve_in_usd:"10000000",volume_usd:{...pool.attributes.volume_usd,h24:"10000000"}} };
    const wrong = { ...alternative, id:"solana_"+SOL_MINT, attributes:{...alternative.attributes,address:SOL_MINT,reserve_in_usd:"1000000000"}, relationships:{...pool.relationships,base_token:{data:{id:"solana_"+SOL_MINT,type:"token"}}}};
    const {cg,cgi} = providers({data:[wrong,pool,alternative]});
    expect((await researchPool(cg,cgi,mint,"top",true))?.address).toBe(USDC_MINT);
    expect((await researchPool(cg,cgi,mint,"top"))?.address).toBe(addr);
  });
  it("keeps configured CoinGecko plans and uses the credential-free GeckoTerminal host only when keyless", async () => {
    const keyed = providers({ data: pool });
    expect(researchFeeds(keyed)).toBe(keyed);
    const client = new CoinGeckoClient({ baseUrl: "https://example.invalid", plan: "keyless", ratePerMinute: 1 });
    const { cg, cgi } = researchFeeds({ cg: createEndpoints(client), cgi: createIntelEndpoints(client) });
    const read = vi.fn(async () => new Response(JSON.stringify({ data: pool })));
    vi.stubGlobal("fetch", read);
    try {
      expect((await researchPool(cg, cgi, mint, addr))?.provider).toBe("GeckoTerminal");
      expect(read).toHaveBeenCalledWith(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${addr}`,
        { headers: { accept: "application/json" }, signal: expect.any(AbortSignal) });
    } finally { vi.unstubAllGlobals(); }
  });
  it("requires a matching base mint and exact pool address, reusing the provider cache", async () => {
    const { cg, cgi, request } = providers({ data: pool });
    const p = await researchPool(cg, cgi, mint, addr);
    expect(p).toMatchObject({ address: addr, mint, dex: "orca", quoteMint: SOL_MINT, reserve: 174145.7327 });
    expect(p?.eventsUnavailable).toContain("PumpSwap");
    expect(await researchPool(cg, cgi, SOL_MINT, addr)).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    expect(await researchPool(cg, cgi, mint, addr.toLowerCase())).toBeNull();
  });

  it("offers liquidity history on supported venues, but never guesses pool identity", async () => {
    const { cg, cgi } = providers({ data: [{ ...pool, relationships: { ...pool.relationships, dex: { data: { id: "meteora-damm-v2" } } } }] });
    expect((await researchPool(cg, cgi, mint, "top"))?.eventsUnavailable).toBeNull();
    expect(await researchPool(cg, cgi, SOL_MINT, "top")).toBeNull();
  });

  it("propagates unknown coverage, source age, holder concentration and mismatched mints", () => {
    const env = { data: TokenInfoSchema.parse(info.data), cacheStatus: "STALE", fetchedAt: quoteTime, plan: "pro", source: "coingecko", endpoint: info.endpoint } as const;
    expect(tokenEvidence(env, mint)).toMatchObject({ honeypot: "Unknown", top10: 40.7814, holders: 1015152, stale: true });
    expect(tokenEvidence(env, mint.toLowerCase())).toBeNull();
  });

  it("sorts and deduplicates candles and excludes unclosed or malformed rows", () => {
    const bar = [7200, 1, 2, 1, 1.5, 200];
    const closed = closedCandles([bar, [3600, 1, 2, 1, 2, 10], bar, [10800, 1, 1, 1, 1, 0], [100, 2, 1, 1, 1, 20]], 3600_000, 10800_000);
    expect(closed.map((x) => x.t)).toEqual([3600_000, 7200_000]);
  });

  it("reports removals and excludes swaps of another pool or a mismatched token", () => {
    const { base_token_address: base, ...row } = removals.data.data[0]!.attributes;
    const sample = poolActivity(removals.data.data, { mint: base, address: addr }, "liquidity");
    expect(sample.rows[0]?.kind).toBe("remove");
    expect(sample.rows[0]?.amount).toBeCloseTo(17073.44);
    const swap = { ...row, kind: "buy", pool_address: addr, to_token_address: mint };
    const trades = poolActivity([swap, { ...swap, to_token_address: SOL_MINT }, { ...swap, pool_address: "other" }].map((attributes) => ({ attributes })), { mint, address: addr }, "trades");
    expect(trades).toMatchObject({ count: 1, skipped: 2 });
  });

  it("compares side-aware size and quote against observed reserves and suppresses stale comparisons", async () => {
    const { cg, cgi } = providers({ data: pool });
    const p = { ...(await researchPool(cg, cgi, mint, addr))!, price: 1, reserve: 1000, volume: null };
    const buy = { side: "buy", counterMint: USDC_MINT, input: 11, output: 10, quotedAt: quoteTime } as const;
    expect(poolQuote(p, buy)).toMatchObject({ size: 11, assumesPeg: true, reservePct: expect.closeTo(1.1), volumePct: null });
    expect(poolQuote(p, buy)?.gap).toBeCloseTo(10);
    expect(poolQuote(p, { ...buy, side: "sell", input: 10, output: 11 })?.gap).toBeCloseTo(-10);
    expect(poolQuote(p, { ...buy, quotedAt: quoteTime + 301_000 })).toBeNull();
    expect(poolQuote({ ...p, stale: true }, buy)).toBeNull();
    expect(poolQuote({ ...p, quotePrice: null }, { ...buy, counterMint: SOL_MINT })?.gap).toBeNull();
  });
});
