import { describe, expect, it, vi } from "vitest";
import { SOL_MINT } from "@axior/asset-registry";

vi.mock("server-only", () => ({}));
vi.mock("./context", () => ({ ctx: () => ({ env: { JUPITER_API_KEY: "unit-test-only" } }) }));

const { jupiterSearch, solanaResearch } = await import("./discovery");
const { queueJupiter } = await import("./jupiter");

describe("discovery inputs and provider budget", () => {
  it("rejects malformed pool addresses before calling providers", async () => {
    await expect(solanaResearch(SOL_MINT, "not-a-pool")).resolves.toBeNull();
  });

  it("coalesces identical lookups, keeps API credentials out of URLs and shares Jupiter request spacing", async () => {
    vi.useFakeTimers();
    const read = vi.fn(async () => new Response(JSON.stringify([{ id: SOL_MINT, symbol: "SOL" }])));
    vi.stubGlobal("fetch", read);
    try {
      const results = await Promise.all([jupiterSearch("SOL"), jupiterSearch(" SOL ")]);
      expect(results[0]?.rows[0]?.mint).toBe(SOL_MINT);
      expect(results[0]).toEqual(results[1]);
      await jupiterSearch("SOL");
      expect(read).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledWith("https://api.jup.ag/tokens/v2/search?query=SOL", expect.objectContaining({
        headers: { accept: "application/json", "x-api-key": "unit-test-only" },
      }));
      const next = vi.fn(async () => true);
      const queued = queueJupiter(next);
      await vi.advanceTimersByTimeAsync(1049);
      expect(next).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await expect(queued).resolves.toBe(true);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
