import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { CoinGeckoClient, createEndpoints, createIntelEndpoints } from "@axior/coingecko";
import pools from "../../../../packages/intelligence/src/__fixtures__/cg/token-pools-bonk.json";

const { ctx } = vi.hoisted(() => ({ ctx: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/context", () => ({ ctx }));
vi.mock("@/server/respond", () => import("./respond"));
vi.mock("@/server/pool-research", () => import("./pool-research"));

const { GET } = await import("../app/api/v1/markets/longtail/route");

function configure(plan: "keyless" | "pro") {
  const provider = vi.fn(async () => new Response(JSON.stringify(pools.data)));
  const client = new CoinGeckoClient({ plan, baseUrl: "https://example.invalid", ratePerMinute: 10 }, { fetch: provider });
  ctx.mockReturnValue({ flags: { coingeckoPlan: plan }, cg: createEndpoints(client), cgi: createIntelEndpoints(client) });
  return provider;
}

const list = (source: string) => GET(new NextRequest(`https://example.invalid/api/v1/markets/longtail?source=${source}`));

afterEach(() => { vi.unstubAllGlobals(); });

describe("long-tail pool listing", () => {
  it.each(["trending", "new"])("uses the public Solana %s feed without credentials and labels its source", async (source) => {
    const configured = configure("keyless");
    const read = vi.fn(async () => new Response(JSON.stringify(pools.data)));
    vi.stubGlobal("fetch", read);
    const response = await list(source);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.meta).toMatchObject({ source: `GeckoTerminal · Solana ${source} pools`, plan: "keyless" });
    expect(body.data[0]).toMatchObject({ poolAddress: pools.data.data[0]!.attributes.address });
    expect(read).toHaveBeenCalledWith(`https://api.geckoterminal.com/api/v2/networks/solana/${source}_pools?page=1`,
      { signal: expect.any(AbortSignal), headers: { accept: "application/json" } });
    expect(configured).not.toHaveBeenCalled();
  });

  it("keeps the configured CoinGecko client, included tokens and original source on paid plans", async () => {
    const configured = configure("pro");
    const read = vi.fn();
    vi.stubGlobal("fetch", read);
    const body = await (await list("trending")).json();
    expect(body.meta.source).toBe("coingecko:/onchain/networks/solana/trending_pools");
    expect(configured).toHaveBeenCalledWith(expect.stringContaining("include=base_token%2Cquote_token%2Cdex"), expect.anything());
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps Megafilter plan-restricted without querying either API", async () => {
    const configured = configure("keyless");
    const read = vi.fn();
    vi.stubGlobal("fetch", read);
    expect((await list("megafilter")).status).toBe(402);
    expect(configured).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });
});
