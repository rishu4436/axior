import "server-only";
import { ISSUERS, PYTH_FEEDS_GENERATED_AT, pythFeedsFor, verifiedAssets, type IssuerProfile } from "@axior/asset-registry";
import { Dec } from "@axior/financial-engine";
import { decodeMint, decodePriceUpdateV2, fetchHermesLatest, getMultipleAccounts, HermesError, type HermesPrice, type MintInfo, type PythPrice } from "@axior/solana";
import { ctx } from "./context";
import { getLendingMarkets } from "./lending";
import { buildReference, hermesQuote, pickQuote, usEquitySessionOpen, type Quote, type ReferenceView } from "./rwa-reference";

export interface RwaCollateral { venue: "jupiter-lend" | "kamino"; marketId: string; debt: string; maxLtv: number; liquidationThreshold: number | null; borrowRate: number | null; rateKind: "APR" | "APY"; borrowableAtomic: string | null; debtDecimals: number | null }
export interface RwaIntel {
  assetId: string;
  symbol: string;
  mint: string;
  underlying: string | null;
  issuer: IssuerProfile | null;
  onChain: { supplyUi: number | null; decimals: number; multiplier: number | null; pendingMultiplier: { value: number; effectiveAt: number } | null; mintAuthority: string | null; freezeAuthority: string | null; permanentDelegate: string | null; paused: boolean | null; transferHook: string | null; extensions: string[]; metadataName: string | null; metadataUri: string | null } | null;
  reference: ReferenceView;
  collateral: RwaCollateral[];
}

const g = globalThis as unknown as { __axiorRwaIntel?: { at: number; data: { assets: RwaIntel[]; fetchedAt: number; feedsGeneratedAt: string; hermes: { configured: boolean; ok: boolean; error: string | null } } } };

function onChainQuote(p: PythPrice | null, label: string, account: string): Quote | null {
  if (!p || !(p.price > 0) || !p.publishTime) return null;
  return { price: Dec.from(p.price.toFixed(8)), timestamp: p.publishTime * 1000, source: label, account, confBps: p.price > 0 ? Math.ceil((p.conf / p.price) * 10_000) : undefined };
}

export async function getRwaIntelligence() {
  const cached = g.__axiorRwaIntel;
  const requestedAt = Date.now();
  if (cached && requestedAt - cached.at < 60_000 && usEquitySessionOpen(cached.data.fetchedAt) === usEquitySessionOpen(requestedAt)) return cached.data;
  const xs = verifiedAssets().filter((a) => a.categories.includes("TOKENIZED_SECURITY"));
  const rpc = ctx().rpcUrl;
  const hermesKey = ctx().env.PYTH_HERMES_API_KEY;
  const feeds = xs.map((a) => pythFeedsFor(a.id));
  const feedAccounts = feeds.flatMap((f) => [f?.equity?.account, f?.redemptionRate?.account, f?.tokenUsd?.account]);
  const keys = [...xs.map((a) => a.mint), ...feedAccounts.filter((x): x is string => !!x)];
  const cgIds = xs.map((a) => a.coingeckoId).filter((id): id is string => !!id);

  const hermesIds = [...new Set(feeds.flatMap((f) => [f?.equity?.id, f?.redemptionRate?.id, f?.tokenUsd?.id]).filter((id): id is string => !!id))];
  const [accs, lending, hermesResult, cgResult] = await Promise.all([
    getMultipleAccounts(rpc, keys),
    getLendingMarkets().catch(() => null),
    hermesKey
      ? fetchHermesLatest(hermesIds, hermesKey).then((r) => ({ ok: true as const, ...r, error: null })).catch((e) => ({ ok: false as const, prices: new Map<string, HermesPrice>(), fetchedAt: Date.now(), notEntitled: [] as string[], error: e instanceof HermesError ? e.message : "Hermes request failed" }))
      : Promise.resolve({ ok: false as const, prices: new Map<string, HermesPrice>(), fetchedAt: Date.now(), notEntitled: [] as string[], error: null }),
    cgIds.length
      ? ctx().cg.simplePrice(cgIds).then((env) => env).catch(() => null)
      : Promise.resolve(null),
  ]);
  const byKey = new Map(keys.map((k, i) => [k, accs[i]]));
  const now = Date.now();
  const readPyth = (acct?: string): PythPrice | null => {
    const a = acct ? byKey.get(acct) : null;
    if (!a) return null;
    try { return decodePriceUpdateV2(a.owner, a.data); } catch { return null; }
  };
  const hermesOf = (id?: string) => (id ? hermesResult.prices.get(id.replace(/^0x/, "").toLowerCase()) : undefined);

  const assets: RwaIntel[] = xs.map((a, i) => {
    const m = byKey.get(a.mint);
    let mint: MintInfo | null = null;
    try { mint = m ? decodeMint(m.data) : null; } catch { mint = null; }
    const f = feeds[i];
    const eqChain = readPyth(f?.equity?.account);
    const rrChain = readPyth(f?.redemptionRate?.account);
    const tokChain = readPyth(f?.tokenUsd?.account);
    const eqHermes = hermesQuote(hermesOf(f?.equity?.id), `Pyth Hermes ${f?.equity?.symbol ?? "equity"}`);
    const tokHermes = hermesQuote(hermesOf(f?.tokenUsd?.id), `Pyth Hermes ${f?.tokenUsd?.symbol ?? "token"}`);
    const rrHermes = hermesOf(f?.redemptionRate?.id);
    const cgId = a.coingeckoId;
    const cgRow = cgId && cgResult?.data ? cgResult.data[cgId] : undefined;
    const cgToken: Quote | null = cgRow && typeof cgRow.usd === "number" && cgRow.usd > 0 && typeof cgRow.last_updated_at === "number"
      ? { price: Dec.fromNumberUnsafe(cgRow.usd), timestamp: cgRow.last_updated_at * 1000, source: "coingecko:simple/price" }
      : null;
    const equity = pickQuote(eqHermes, onChainQuote(eqChain, `Pyth on-chain ${f?.equity?.symbol ?? "equity"}`, f?.equity?.account ?? ""));
    const token = pickQuote(cgToken, tokHermes, onChainQuote(tokChain, `Pyth on-chain ${f?.tokenUsd?.symbol ?? "token"}`, f?.tokenUsd?.account ?? ""));
    const mult = mint?.scaledUiAmount?.multiplier ?? null;
    const spt = mult != null ? { value: Dec.from(mult.toFixed(12)), timestamp: now } : null;
    const rrPrice = rrHermes && Number(rrHermes.price) > 0 ? { value: Number(rrHermes.price), publishTime: rrHermes.publishTime, account: `hermes:${f?.redemptionRate?.symbol}` }
      : rrChain ? { value: rrChain.price, publishTime: rrChain.publishTime * 1000, account: f!.redemptionRate!.account } : null;
    const reference = buildReference({
      underlyingId: a.underlying ?? "",
      now,
      hermesConfigured: Boolean(hermesKey),
      hermesError: hermesResult.error,
      hermesNotEntitled: Boolean(f?.equity?.id && hermesResult.notEntitled.includes(f.equity.id.replace(/^0x/, "").toLowerCase())),
      equity,
      token,
      shares: spt,
      redemption: rrPrice,
      equityAccount: f?.equity?.account,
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
      reference,
      collateral,
    };
  });
  const data = {
    assets, fetchedAt: now, feedsGeneratedAt: PYTH_FEEDS_GENERATED_AT,
    hermes: { configured: Boolean(hermesKey), ok: hermesResult.ok, error: hermesResult.error, notEntitledCount: hermesResult.notEntitled.length },
  };
  g.__axiorRwaIntel = { at: now, data };
  return data;
}
