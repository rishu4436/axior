import { describe, expect, it } from "vitest";
import { loadServerEnv, publicFlags, resolveCoinGecko } from "./env";

const publicFlagsOf = (src: Record<string, string>) => publicFlags(loadServerEnv(src));

describe("env validation", () => {
  it("defaults to demo mode, keyless CoinGecko and disabled broadcasting", () => {
    const env = loadServerEnv({});
    expect(env.DEFAULT_TRADING_MODE).toBe("demo");
    expect(env.MAINNET_BROADCAST_ENABLED).toBe(false);
    expect(resolveCoinGecko(env)).toMatchObject({ plan: "keyless", baseUrl: "https://api.coingecko.com/api/v3" });
  });
  it("enables new leveraged positions only with both flags and a configured ticket secret", () => {
    const live = { MAINNET_BROADCAST_ENABLED: "true", EXECUTION_TICKET_SECRET: "x".repeat(32) };
    expect(publicFlagsOf({}).livePerpsEnabled).toBe(false);
    expect(publicFlagsOf(live).livePerpsEnabled).toBe(false);
    expect(publicFlagsOf({ LIVE_PERPS_ENABLED: "true" }).livePerpsEnabled).toBe(false);
    expect(publicFlagsOf({ ...live, EXECUTION_TICKET_SECRET: "", LIVE_PERPS_ENABLED: "true" }).livePerpsEnabled).toBe(false);
    expect(publicFlagsOf({ ...live, LIVE_PERPS_ENABLED: "true" }).livePerpsEnabled).toBe(true);
  });
  it("requires a ticket secret for public broadcast and refuses autonomous execution", () => {
    // MAINNET_BROADCAST_ENABLED is now the public kill switch (user-signed only); without a ticket secret it stays off.
    expect(publicFlagsOf({ MAINNET_BROADCAST_ENABLED: "true" }).broadcastEnabled).toBe(false);
    expect(publicFlagsOf({ MAINNET_BROADCAST_ENABLED: "true", EXECUTION_TICKET_SECRET: "x".repeat(32) }).broadcastEnabled).toBe(true);
    expect(() => loadServerEnv({ AUTONOMOUS_EXECUTION_ENABLED: "true" })).toThrow(/not permitted/);
  });
  it("demo key uses api.coingecko.com with the demo header", () => {
    const cg = resolveCoinGecko(loadServerEnv({ COINGECKO_API_KEY: "CG-x" }));
    expect(cg).toMatchObject({ plan: "demo", authHeader: "x-cg-demo-api-key", baseUrl: "https://api.coingecko.com/api/v3" });
  });
  it("pro key requires pro base URL", () => {
    const cg = resolveCoinGecko(loadServerEnv({ COINGECKO_API_KEY: "k", COINGECKO_API_BASE_URL: "https://pro-api.coingecko.com/api/v3" }));
    expect(cg).toMatchObject({ plan: "pro", authHeader: "x-cg-pro-api-key" });
    expect(() => resolveCoinGecko(loadServerEnv({ COINGECKO_API_KEY: "k", COINGECKO_API_PLAN: "pro", COINGECKO_API_BASE_URL: "https://example.com" }))).toThrow(/10010/);
  });
  it("rejects malformed values", () => {
    expect(() => loadServerEnv({ SOLANA_MAINNET_RPC_URL: "not a url" })).toThrow();
    expect(() => loadServerEnv({ DEFAULT_DEMO_BALANCE: "-5" })).toThrow();
    expect(() => loadServerEnv({ DEFAULT_TRADING_MODE: "yolo" })).toThrow();
  });
  it("public flags never contain secrets", () => {
    const flags = publicFlags(loadServerEnv({ COINGECKO_API_KEY: "SECRET123", JUPITER_API_KEY: "SECRET456", PYTH_HERMES_API_KEY: "SECRET789" }));
    expect(JSON.stringify(flags)).not.toMatch(/SECRET/);
    expect(flags.pythHermesConfigured).toBe(true);
    expect(publicFlags(loadServerEnv({})).pythHermesConfigured).toBe(false);
  });
});
