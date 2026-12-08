import { describe, expect, it } from "vitest";
import { capabilityMatrix, jupTokenRow, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "./analytics/discovery";

describe("discovery (§6.1/§6.2)", () => {
  it("normalizes a Jupiter Tokens V2 row and rejects malformed mints", () => {
    const t = jupTokenRow({ id: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "Bonk", name: "Bonk", decimals: 5, tokenProgram: TOKEN_PROGRAM, holderCount: 1021423, liquidity: 5467341.2, usdPrice: 0.00000188, isVerified: true, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 22.1 } });
    expect(t?.decimals).toBe(5); expect(t?.audit?.mintAuthorityDisabled).toBe(true); expect(t?.usdPrice).toBeGreaterThan(0);
    expect(jupTokenRow({ id: "not-a-mint" })).toBeNull();
    expect(jupTokenRow(null)).toBeNull();
  });
  it("only the reviewed registry makes a mint live-eligible; quotes never do", () => {
    const m = capabilityMatrix({ discoveredBy: ["Jupiter Tokens V2"], marketData: true, candles: true, registry: null, mint: { program: TOKEN_PROGRAM, extensions: [], mintAuthority: null, freezeAuthority: null }, network: "solana" });
    const s = Object.fromEntries(m.map((c) => [c.capability, c.state]));
    expect(s).toEqual({ DISCOVERED: "YES", RESEARCH_AVAILABLE: "YES", QUOTE_AVAILABLE: "NOT_CHECKED", DEMO_AVAILABLE: "NO", LIVE_ELIGIBLE: "NO", RESTRICTED: "UNKNOWN" });
    const reg = capabilityMatrix({ discoveredBy: ["AXIOR registry"], marketData: true, candles: true, registry: { verified: true, tradable: true, demo: true }, mint: { program: TOKEN_PROGRAM, extensions: [], mintAuthority: null, freezeAuthority: null }, network: "solana" });
    expect(reg.find((c) => c.capability === "LIVE_ELIGIBLE")!.state).toBe("YES");
  });
  it("adverse mint controls and Token-2022 extensions are named and restrict", () => {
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
