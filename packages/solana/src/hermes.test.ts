import { describe, expect, it, vi } from "vitest";
import { Dec } from "@axior/financial-engine";
import { acceptConfidence, confBpsOf, fetchHermesLatest, HERMES_BASE, HERMES_USER_AGENT, HermesError, parseHermesLatest, scalePyth, MAX_CONF_BPS } from "./hermes";

const NVDA = "b1073854ed24cbc755dc527418f52b7d271f6cc967bbf8d8129112b18860a593";
const fixture = {
  binary: { encoding: "hex", data: [] },
  parsed: [
    {
      id: NVDA,
      price: { price: "18001500000", conf: "1500000", expo: -8, publish_time: 1_733_000_000 },
      ema_price: { price: "18000000000", conf: "1500000", expo: -8, publish_time: 1_733_000_000 },
      metadata: { slot: 1, proof_available_time: 1_733_000_000, prev_publish_time: 1_732_999_999 },
    },
  ],
};

describe("Hermes price scaling and parsing", () => {
  it("scales price × 10^expo exactly", () => {
    expect(scalePyth("18001500000", -8).toString()).toBe("180.015");
    expect(scalePyth("5", 2).toString()).toBe("500");
    expect(scalePyth("7", 0).toString()).toBe("7");
  });
  it("parses a documented Hermes payload and ignores a malformed row", () => {
    const [p] = parseHermesLatest({ ...fixture, parsed: [...fixture.parsed, { id: "nope" }] });
    expect(p).toMatchObject({ id: NVDA, price: "180.015", conf: "0.015", publishTime: 1_733_000_000_000 });
    expect(p!.confBps).toBe(1); // 0.015/180.015 ≈ 0.8 bps, rounded up
    expect(() => parseHermesLatest({ parsed: null })).toThrow(/missing parsed/);
  });
  it("rejects a wide confidence interval at the 2% threshold", () => {
    const tight = { price: "100", confBps: 200 };
    const wide = { price: "100", confBps: 201 };
    expect(acceptConfidence(tight)).toBe(true);
    expect(acceptConfidence(wide)).toBe(false);
    expect(MAX_CONF_BPS).toBe(200);
    expect(confBpsOf(Dec.from("100"), Dec.from("2"))).toBe(200);
  });
});

describe("fetchHermesLatest", () => {
  it("sends the key only as Authorization: Bearer, never as a query parameter", async () => {
    const key = "test-key-not-a-real-secret";
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(String(url)).toContain(`${HERMES_BASE}/v2/updates/price/latest?`);
      expect(String(url)).toContain(`ids[]=${NVDA}`);
      expect(String(url)).not.toContain(key);
      expect(String(url).toLowerCase()).not.toContain("api_key");
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${key}`);
      return { ok: true, status: 200, json: async () => fixture } as Response;
    });
    const { prices } = await fetchHermesLatest(["0x" + NVDA.toUpperCase(), NVDA], key, fetchImpl as unknown as typeof fetch);
    expect(prices.get(NVDA)?.price).toBe("180.015");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it("maps 401/403 without echoing a body or key", async () => {
    const key = "test-key-not-a-real-secret";
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: key }) }) as Response);
    await expect(fetchHermesLatest([NVDA], key, fetchImpl as unknown as typeof fetch)).rejects.toMatchObject({ status: 401, message: "Hermes unauthorized" });
    await expect(fetchHermesLatest([NVDA], key, fetchImpl as unknown as typeof fetch)).rejects.toSatisfy((err: unknown) => err instanceof HermesError && !err.message.includes(key));
  });
});

describe("entitlement handling", () => {
  it("drops an unentitled feed from a 403 and retries the rest, never putting the key in the error", async () => {
    const key = "test-key-not-a-real-secret";
    const denied = "aa".repeat(32);
    const ok = "bb".repeat(32);
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      expect(headers["User-Agent"]).toBe(HERMES_USER_AGENT);
      expect(String(url)).not.toContain(key);
      if (String(url).includes(denied)) {
        return { ok: false, status: 403, text: async () => `Not entitled: feed ${denied} (no grant accepts this feed (asset type 'equity'))`, json: async () => ({}) } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ parsed: [{ id: ok, price: { price: "100", conf: "1", expo: 0, publish_time: 1_733_000_000 } }] }) } as Response;
    });
    const r = await fetchHermesLatest([denied, ok], key, fetchImpl as unknown as typeof fetch);
    expect(r.notEntitled).toEqual([denied]);
    expect(r.prices.get(ok)?.price).toBe("100");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it("keeps retrying past a dozen unentitled feeds so a later entitled quote is still returned", async () => {
    const key = "test-key-not-a-real-secret";
    const denied = Array.from({ length: 15 }, (_, i) => (i + 1).toString(16).padStart(2, "0").repeat(32));
    const ok = "cc".repeat(32);
    let n = 0;
    const fetchImpl = vi.fn(async (url: string) => {
      n += 1;
      const still = denied.filter((id) => String(url).includes(id));
      if (still.length) {
        return { ok: false, status: 403, text: async () => `Not entitled: feed ${still[0]} (no grant)`, json: async () => ({}) } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ parsed: [{ id: ok, price: { price: "7", conf: "1", expo: 0, publish_time: 1_733_000_000 } }] }) } as Response;
    });
    const r = await fetchHermesLatest([...denied, ok], key, fetchImpl as unknown as typeof fetch);
    expect(r.notEntitled).toHaveLength(15);
    expect(r.prices.get(ok)?.price).toBe("7");
    expect(n).toBe(16);
  });
});
