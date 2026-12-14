import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { USDC_MINT } from "@axior/asset-registry";
import { loadServerEnv } from "@axior/config";
import { MAX_REFERENCE_AGE_MS } from "../qa/pricing";

const { simplePrice } = vi.hoisted(() => ({ simplePrice: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../context", () => ({ ctx: () => ({
  cg: { simplePrice },
  env: loadServerEnv({ MAINNET_BROADCAST_ENABLED: "true", EXECUTION_TICKET_SECRET: "x".repeat(48) }),
}) }));
const { evaluateLive } = await import("./policy");

const now = 1_800_000_000_000;
const quote = {
  cacheStatus: "HIT",
  fetchedAt: now - 5000,
  data: { solana: { usd: 100, last_updated_at: now / 1000 - 10 }, "usd-coin": { usd: 1, last_updated_at: now / 1000 - 15 } },
};
const prepare = () => evaluateLive({
  diffs: [
    { kind: "lamports", account: "wallet", before: "200000000", after: "190000000", delta: "-10000000" },
    { kind: "token", account: "ata", mint: USDC_MINT, before: "0", after: "1000000", delta: "1000000" },
  ],
  inspectionOk: true, simulationOk: true, ttlMs: 60_000, slippageBps: 100,
  ticket: { kind: "swap", wallet: "wallet", messageHash: "message" },
});

describe("execution reference prices", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
  afterEach(() => { vi.useRealTimers(); simplePrice.mockReset(); });

  it("uses the larger side plus the 5% buffer when prices are current", async () => {
    simplePrice.mockResolvedValue(quote);
    expect(await prepare()).toMatchObject({ eligible: true, notionalUsd: "1.05", ticketExpiresAt: now + 60_000 });
  });
  it("limits the ticket lifetime to the oldest moving leg's remaining freshness", async () => {
    const last_updated_at = (now - MAX_REFERENCE_AGE_MS + 5000) / 1000;
    simplePrice.mockResolvedValue({ ...quote, data: { ...quote.data, solana: { usd: 100, last_updated_at } } });
    expect(await prepare()).toMatchObject({ eligible: true, ticketExpiresAt: now + 5000 });
  });
  it.each([
    ["stale fallback", { cacheStatus: "STALE" }],
    ["unknown cache status", { cacheStatus: undefined }],
    ["missing fetch time", { fetchedAt: undefined }],
    ["old fetch time", { fetchedAt: now - 31_000 }],
    ["future fetch time", { fetchedAt: now + 1000 }],
    ["missing price", { data: { solana: quote.data.solana } }],
    ["missing observation time", { data: { ...quote.data, solana: { usd: 100 } } }],
    ["stale observation", { data: { ...quote.data, solana: { usd: 100, last_updated_at: (now - MAX_REFERENCE_AGE_MS) / 1000 } } }],
    ["future observation", { data: { ...quote.data, solana: { usd: 100, last_updated_at: now / 1000 + 1 } } }],
    ["zero price", { data: { ...quote.data, solana: { ...quote.data.solana, usd: 0 } } }],
    ["nonfinite price", { data: { ...quote.data, solana: { ...quote.data.solana, usd: Infinity } } }],
  ])("refuses a ticket for %s", async (_, overrides) => {
    simplePrice.mockResolvedValue({ ...quote, ...overrides });
    const result = await prepare();
    expect(result.eligible).toBe(false);
    expect(result.ticket).toBeUndefined();
    expect(result.reasons.join(" ")).toMatch(/fresh/);
  });
});
