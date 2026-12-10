import { describe, expect, it } from "vitest";
import { requireVerifiedMint, resolveTradableMint, isReviewedMint, searchBySymbol, verifiedAssets, byMint, type AssetRecord } from "./index";

describe("asset registry", () => {
  it("contains live-verified core assets keyed by mint", () => {
    const usdc = byMint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    expect(usdc?.symbol).toBe("USDC");
    expect(usdc?.decimals).toBe(6);
    expect(usdc?.sources.length).toBe(2);
    expect(verifiedAssets().length).toBeGreaterThan(0);
  });
  it("a malicious token reusing a legitimate symbol never inherits verified status", () => {
    const fake: AssetRecord = { ...byMint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")!, mint: "FakeUSDC111111111111111111111111111111111111", verification: "UNVERIFIED", sources: [] };
    const list = [...verifiedAssets(), fake];
    expect(searchBySymbol("USDC", list).length).toBe(2); // symbol is ambiguous by design
    expect(() => requireVerifiedMint(fake.mint, list)).toThrow(/UNVERIFIED/);
    expect(() => requireVerifiedMint("NotInRegistry1111111111111111111111111111111")).toThrow(/not in the AXIOR verified registry/);
  });
  it("tokenized equities carry issuer, underlying and transfer restrictions", () => {
    const nv = verifiedAssets().find((a) => a.id === "nvdax");
    if (!nv) return; // only when verified live
    expect(nv.underlying).toBe("NASDAQ:NVDA");
    expect(nv.categories).toContain("TOKENIZED_SECURITY");
    expect(nv.transferRestrictions).toBeTruthy();
  });
  it("resolveTradableMint: reviewed mints resolve; others only from server-admitted records; MISMATCH stays blocked", () => {
    const bonk = verifiedAssets().find((a) => a.id === "bonk")!;
    expect(resolveTradableMint(bonk.mint).id).toBe("bonk");
    expect(isReviewedMint(bonk.mint)).toBe(true);
    const unknown = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";
    expect(isReviewedMint(unknown)).toBe(false);
    expect(() => resolveTradableMint(unknown)).toThrow(/not admitted/);
    const admitted = { ...bonk, id: `mint:${unknown}`, mint: unknown, verification: "UNVERIFIED" as const };
    expect(resolveTradableMint(unknown, [admitted]).id).toBe(`mint:${unknown}`);
    const bad = { ...bonk, mint: "Bad1111111111111111111111111111111111111111", verification: "MISMATCH" as const };
    expect(() => resolveTradableMint(bad.mint, [bad], [bad])).toThrow(/MISMATCH/);
  });
});
