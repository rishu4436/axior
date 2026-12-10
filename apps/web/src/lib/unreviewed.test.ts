import { describe, expect, it } from "vitest";
import { mintWarnings, unreviewedRecord, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, type MintFacts } from "./unreviewed";

const clean: MintFacts = { program: TOKEN_PROGRAM, decimals: 6, mintAuthority: null, freezeAuthority: null, extensions: [], transferFee: null, transferHookProgram: null, permanentDelegate: null, nonTransferable: false, defaultAccountState: null, pausable: null };
const jup = { symbol: "POPCAT", name: "Popcat", decimals: 9, liquidityUsd: 2_000_000, isVerified: true, organicScoreLabel: "high" };

describe("unreviewed token warnings", () => {
  it("always carries the NOT_REVIEWED warning; clean mint with deep liquidity has nothing else", () => {
    const w = mintWarnings({ ...clean, decimals: 9 }, jup);
    expect(w.map((x) => x.code)).toEqual(["NOT_REVIEWED"]);
  });
  it("names freeze/mint authority, Token-2022 fee and hook, and low liquidity", () => {
    const m: MintFacts = { ...clean, program: TOKEN_2022_PROGRAM, mintAuthority: "MintAuth1111", freezeAuthority: "Freeze1111", extensions: ["TransferFeeConfig", "TransferHook"], transferFee: { olderBps: 100, newerBps: 250, newerMaxFee: "1000" }, transferHookProgram: "Hook111" };
    const w = mintWarnings(m, { ...jup, decimals: 6, liquidityUsd: 12_345, isVerified: false });
    const codes = w.map((x) => x.code);
    expect(codes).toEqual(expect.arrayContaining(["NOT_REVIEWED", "MINT_AUTHORITY", "FREEZE_AUTHORITY", "TRANSFER_FEE", "TRANSFER_HOOK", "LOW_LIQUIDITY", "JUPITER_UNVERIFIED"]));
    expect(w.find((x) => x.code === "TRANSFER_FEE")!.message).toMatch(/2\.50%/);
    expect(w.find((x) => x.code === "LOW_LIQUIDITY")!.message).toMatch(/12,345/);
  });
  it("Token-2022 extensions on a classic SPL mint are ignored; unknown liquidity is a warning", () => {
    const w = mintWarnings({ ...clean, transferHookProgram: "Hook111" }, { ...jup, decimals: 6, liquidityUsd: null });
    expect(w.map((x) => x.code)).toEqual(["NOT_REVIEWED", "LIQUIDITY_UNKNOWN"]);
  });
  it("trading record takes decimals and program from chain, never from Jupiter", () => {
    const r = unreviewedRecord("Mint1111", clean, jup, []);
    expect(r.decimals).toBe(6); expect(r.tokenProgram).toBe(TOKEN_PROGRAM); expect(r.verification).toBe("UNVERIFIED"); expect(r.id).toBe("mint:Mint1111");
    expect(mintWarnings(clean, jup).some((x) => x.code === "DECIMALS_MISMATCH")).toBe(true);
  });
});
