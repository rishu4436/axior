import "server-only";
import { ISSUERS, PYTH_FEEDS_GENERATED_AT, pythFeedsFor, verifiedAssets, type IssuerProfile } from "@axior/asset-registry";
import { Dec, assessTrackerPremium } from "@axior/financial-engine";
import { decodeMint, decodePriceUpdateV2, getMultipleAccounts, type MintInfo, type PythPrice } from "@axior/solana";
import { ctx } from "./context";
import { getLendingMarkets } from "./lending";

export interface RwaCollateral { venue: "jupiter-lend" | "kamino"; marketId: string; debt: string; maxLtv: number; liquidationThreshold: number | null; borrowRate: number | null; rateKind: "APR" | "APY"; borrowableAtomic: string | null; debtDecimals: number | null }
export interface RwaIntel {
  assetId: string;
  symbol: string;
  mint: string;
  underlying: string | null;
  issuer: IssuerProfile | null;
  onChain: { supplyUi: number | null; decimals: number; multiplier: number | null; pendingMultiplier: { value: number; effectiveAt: number } | null; mintAuthority: string | null; freezeAuthority: string | null; permanentDelegate: string | null; paused: boolean | null; transferHook: string | null; extensions: string[]; metadataName: string | null; metadataUri: string | null } | null;
  reference: {
    source: string;
    underlying: { price: number; publishTime: number; account: string } | null;
    sharesPerToken: { value: number; publishTime: number; account: string } | null;
    tokenPrice: { price: number; publishTime: number; source: string } | null;
    multiplierCheck: { onChain: number; oracle: number; diffBps: number } | null;
    status: "AVAILABLE" | "BLOCKED";
    premiumPct: string | null;
    referencePerToken: string | null;
    reason: string | null;
  };
  collateral: RwaCollateral[];
}

const g = globalThis as unknown as { __axiorRwaIntel?: { at: number; data: { assets: RwaIntel[]; fetchedAt: number; feedsGeneratedAt: string } } };
const MAX_AGE_MS = 15 * 60_000;
const MAX_GAP_MS = 5 * 60_000;

export async function getRwaIntelligence() {
  if (g.__axiorRwaIntel && Date.now() - g.__axiorRwaIntel.at < 60_000) return g.__axiorRwaIntel.data;
  const xs = verifiedAssets().filter((a) => a.categories.includes("TOKENIZED_SECURITY"));
  const rpc = ctx().rpcUrl;
  const feeds = xs.map((a) => pythFeedsFor(a.id));
  const feedAccounts = feeds.flatMap((f) => [f?.equity?.account, f?.redemptionRate?.account, f?.tokenUsd?.account]);
  const keys = [...xs.map((a) => a.mint), ...feedAccounts.filter((x): x is string => !!x)];
  const [accs, lending] = await Promise.all([getMultipleAccounts(rpc, keys), getLendingMarkets().catch(() => null)]);
  const byKey = new Map(keys.map((k, i) => [k, accs[i]]));
  const now = Date.now();
  const readPyth = (acct?: string): PythPrice | null => {
    const a = acct ? byKey.get(acct) : null;
    if (!a) return null;
    try { return decodePriceUpdateV2(a.owner, a.data); } catch { return null; }
  };
  const assets: RwaIntel[] = xs.map((a, i) => {
    const m = byKey.get(a.mint);
    let mint: MintInfo | null = null;
    try { mint = m ? decodeMint(m.data) : null; } catch { mint = null; }
    const f = feeds[i];
    const eq = readPyth(f?.equity?.account), rr = readPyth(f?.redemptionRate?.account), tok = readPyth(f?.tokenUsd?.account);
    const mult = mint?.scaledUiAmount?.multiplier ?? null;
    // Shares per token: the mint's own ScaledUiAmount multiplier is authoritative and always current (it is mint state).
    // The Pyth redemption-rate feed is shown as a cross-check only.
    const spt = mult != null ? { value: Dec.from(mult.toFixed(12)), timestamp: now } : null;
    const assess = assessTrackerPremium({
      underlyingId: a.underlying ?? "",
      token: tok ? { price: Dec.from(tok.price.toFixed(8)), timestamp: tok.publishTime * 1000 } : null,
      underlying: eq ? { price: Dec.from(eq.price.toFixed(8)), timestamp: eq.publishTime * 1000, underlyingId: a.underlying ?? "" } : null,
      sharesPerToken: spt, now, maxAgeMs: MAX_AGE_MS, maxGapMs: MAX_GAP_MS,
    });
    const collateral: RwaCollateral[] = (lending?.borrow ?? []).filter((b) => b.collateral.mint === a.mint).map((b) => ({ venue: b.venue, marketId: b.id, debt: b.debt.symbol, maxLtv: b.maxLtv, liquidationThreshold: b.liquidationThreshold, borrowRate: b.borrowRate, rateKind: b.rateKind, borrowableAtomic: b.borrowableAtomic, debtDecimals: b.debt.decimals }));
    return {
      assetId: a.id, symbol: a.symbol, mint: a.mint, underlying: a.underlying, issuer: a.issuerId ? ISSUERS[a.issuerId] ?? null : null,
      onChain: mint ? {
        supplyUi: mult != null ? (Number(mint.supply) / 10 ** mint.decimals) * mult : Number(mint.supply) / 10 ** mint.decimals,
        decimals: mint.decimals, multiplier: mult,
        pendingMultiplier: mint.scaledUiAmount && mint.scaledUiAmount.newMultiplierEffectiveTimestamp * 1000 > now ? { value: mint.scaledUiAmount.newMultiplier, effectiveAt: mint.scaledUiAmount.newMultiplierEffectiveTimestamp * 1000 } : null,
        mintAuthority: mint.mintAuthority, freezeAuthority: mint.freezeAuthority, permanentDelegate: mint.permanentDelegate, paused: mint.pausable?.paused ?? null,
        transferHook: mint.transferHookProgram, extensions: mint.extensions, metadataName: mint.metadata?.name ?? null, metadataUri: mint.metadata?.uri ?? null,
      } : null,
      reference: {
        source: "Pyth (on-chain push accounts, Solana mainnet)",
        underlying: eq ? { price: eq.price, publishTime: eq.publishTime * 1000, account: f!.equity!.account } : null,
        sharesPerToken: rr ? { value: rr.price, publishTime: rr.publishTime * 1000, account: f!.redemptionRate!.account } : null,
        tokenPrice: tok ? { price: tok.price, publishTime: tok.publishTime * 1000, source: `Pyth ${f!.tokenUsd!.symbol}` } : null,
        multiplierCheck: mult != null && rr ? { onChain: mult, oracle: rr.price, diffBps: Math.round(((rr.price - mult) / mult) * 10_000) } : null,
        status: assess.ok ? "AVAILABLE" : "BLOCKED",
        premiumPct: assess.ok ? assess.premiumPct.toString(4) : null,
        referencePerToken: assess.ok ? assess.referencePerToken.toString(4) : null,
        reason: assess.ok ? null : `${assess.reason}: ${assess.detail}`,
      },
      collateral,
    };
  });
  const data = { assets, fetchedAt: now, feedsGeneratedAt: PYTH_FEEDS_GENERATED_AT };
  g.__axiorRwaIntel = { at: now, data };
  return data;
}
