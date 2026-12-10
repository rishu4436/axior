import { describe, expect, it } from "vitest";
import { capabilityMatrix, jupTokenRow, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "./analytics/discovery";

describe("discovery (§6.1/§6.2)", () => {
  it("normalizes a Jupiter Tokens V2 row and rejects malformed mints", () => {
    const t = jupTokenRow({ id: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "Bonk", name: "Bonk", decimals: 5, tokenProgram: TOKEN_PROGRAM, holderCount: 1021423, liquidity: 5467341.2, usdPrice: 0.00000188, isVerified: true, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 22.1 } });
    expect(t?.decimals).toBe(5); expect(t?.audit?.mintAuthorityDisabled).toBe(true); expect(t?.usdPrice).toBeGreaterThan(0);
    expect(jupTokenRow({ id: "not-a-mint" })).toBeNull();
    expect(jupTokenRow(null)).toBeNull();
  });
  it("a Jupiter-listed SPL mint is live-eligible as NOT REVIEWED; an unlisted one is not", () => {
    const base = { discoveredBy: ["Jupiter Tokens V2"], marketData: true, candles: true, registry: null, mint: { program: TOKEN_PROGRAM, extensions: [], mintAuthority: null, freezeAuthority: null }, network: "solana" as const };
    const listed = capabilityMatrix({ ...base, jupiterListed: true });
    const s = Object.fromEntries(listed.map((c) => [c.capability, c.state]));
    expect(s).toEqual({ DISCOVERED: "YES", RESEARCH_AVAILABLE: "YES", QUOTE_AVAILABLE: "NOT_CHECKED", DEMO_AVAILABLE: "NO", LIVE_ELIGIBLE: "YES", RESTRICTED: "NO" });
    expect(listed.find((c) => c.capability === "LIVE_ELIGIBLE")!.reason).toMatch(/Not reviewed by AXIOR/);
    const unlisted = capabilityMatrix(base);
    expect(unlisted.find((c) => c.capability === "LIVE_ELIGIBLE")!.state).toBe("NO");
    const foreign = capabilityMatrix({ ...base, jupiterListed: true, mint: { ...base.mint, program: "Foreign111111111111111111111111111111111111" } });
    expect(foreign.find((c) => c.capability === "LIVE_ELIGIBLE")!.state).toBe("NO");
    const reg = capabilityMatrix({ discoveredBy: ["AXIOR registry"], marketData: true, candles: true, registry: { verified: true, tradable: true, demo: true }, mint: { program: TOKEN_PROGRAM, extensions: [], mintAuthority: null, freezeAuthority: null }, network: "solana" });
    expect(reg.find((c) => c.capability === "LIVE_ELIGIBLE")!.state).toBe("YES");
  });
  it("adverse mint controls on a Jupiter-listed mint become warnings, not a block", () => {
    const m = capabilityMatrix({ discoveredBy: ["Jupiter Tokens V2"], marketData: true, candles: false, registry: null, mint: { program: TOKEN_2022_PROGRAM, extensions: ["TransferFeeConfig"], mintAuthority: "Auth111", freezeAuthority: "Frz111" }, network: "solana", jupiterListed: true });
    const r = m.find((c) => c.capability === "RESTRICTED")!;
    expect(r.state).toBe("NO");
    expect(r.reason).toMatch(/ticket warnings/); expect(r.reason).toMatch(/freeze authority/); expect(r.reason).toMatch(/TransferFeeConfig/);
  });
  it("adverse mint controls and Token-2022 extensions are named and restrict when not Jupiter-listed", () => {
    const m = capabilityMatrix({ discoveredBy: ["Jupiter Tokens V2"], marketData: false, candles: false, registry: null, mint: { program: TOKEN_2022_PROGRAM, extensions: ["PermanentDelegate", "TransferHook"], mintAuthority: "Auth111", freezeAuthority: null }, network: "solana" });
    const r = m.find((c) => c.capability === "RESTRICTED")!;
    expect(r.state).toBe("YES");
    expect(r.reason).toMatch(/mint authority active/); expect(r.reason).toMatch(/PermanentDelegate/); expect(r.reason).toMatch(/TransferHook/);
    expect(m.find((c) => c.capability === "RESEARCH_AVAILABLE")!.state).toBe("NO");
  });
  it("global (non-Solana) assets are research-only", () => {
    const m = capabilityMatrix({ discoveredBy: ["CoinGecko /search"], marketData: true, candles: true, registry: null, network: "global" });
    expect(m.find((c) => c.capability === "QUOTE_AVAILABLE")!.state).toBe("NO");
    expect(m.find((c) => c.capability === "RESTRICTED")!.state).toBe("YES");
  });
});
