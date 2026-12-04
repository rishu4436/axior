import { describe, expect, it } from "vitest";
import fx from "./__fixtures__/rwa-accounts.json" with { type: "json" };
import { decodeMint, decodePriceUpdateV2, pythPushFeedAccount, scaledUiAmount, PYTH_RECEIVER } from "./index";

const b64 = (s: string) => Uint8Array.from(Buffer.from(s, "base64"));
describe("Token-2022 xStock mint (captured NVDAx account)", () => {
  const m = decodeMint(b64(fx.nvdaxMint.data));
  it("decodes base mint and issuer controls", () => {
    expect(m.decimals).toBe(8);
    expect(m.mintAuthority).not.toBeNull();
    expect(m.freezeAuthority).not.toBeNull();
    expect(m.permanentDelegate).not.toBeNull();
    expect(m.extensions).toEqual(expect.arrayContaining(["ScaledUiAmount", "PermanentDelegate", "Pausable", "TokenMetadata", "TransferHook", "DefaultAccountState"]));
    expect(m.metadata?.name).toBe("NVIDIA xStock");
    expect(m.metadata?.symbol).toBe("NVDAx");
    expect(m.pausable?.paused).toBe(false);
  });
  it("reads the ScaledUiAmount multiplier (shares per token) and scales UI amounts", () => {
    expect(m.scaledUiAmount!.multiplier).toBeGreaterThanOrEqual(1);
    expect(m.scaledUiAmount!.multiplier).toBeLessThan(1.1);
    expect(scaledUiAmount(100_000_000n, 8, 1.5)).toBe(1.5);
  });
});

describe("Pyth on-chain price update (captured Equity.US.NVDA/USD account)", () => {
  it("derives the push-feed PDA and decodes the price message", () => {
    expect(pythPushFeedAccount("b1073854ed24cbc755dc527418f52b7d271f6cc967bbf8d8129112b18860a593")).toBe(fx.pythNvdaEquity.address);
    const p = decodePriceUpdateV2(fx.pythNvdaEquity.owner, b64(fx.pythNvdaEquity.data));
    expect(p.feedId).toBe("b1073854ed24cbc755dc527418f52b7d271f6cc967bbf8d8129112b18860a593");
    expect(p.price).toBeGreaterThan(0);
    expect(p.verification).toBe("Full");
    expect(p.publishTime).toBeGreaterThan(1_700_000_000);
  });
  it("refuses accounts not owned by the Pyth receiver", () => {
    expect(() => decodePriceUpdateV2("11111111111111111111111111111111", b64(fx.pythNvdaEquity.data))).toThrow();
    expect(PYTH_RECEIVER).toBe(fx.pythNvdaEquity.owner);
  });
});
