import "server-only";
import { byId, byMint, ISSUERS, WSOL_MINT } from "@axior/asset-registry";
import type { CgEnvelope } from "@axior/coingecko";
import { usEquitySessionOpen } from "@axior/alerts";
import {
  availabilityFromError, categoryOf, iso, preTradeAssessment, toNum, unavailable, walletActivity, walletComposition, walletPerformance, walletTransfers,
  type Finding, type SourceRef, type ValuedHolding,
} from "@axior/intelligence";
import { readWalletTokens } from "@axior/solana/read";
import { ctx } from "../context";

/** Phase 4: read-only portfolio and pre-trade intelligence. No signing, sending or simulation anywhere in this module. */
const P1 = { priority: "P1" as const };
const cgSrc = (e: CgEnvelope<unknown>, provider: SourceRef["provider"] = "coingecko"): SourceRef => ({ provider, endpoint: e.endpoint, fetchedAt: iso(e.fetchedAt) });
async function safe(kind: string, subject: string, title: string, method: string, fn: () => Promise<Finding>): Promise<Finding> {
  try { return await fn(); } catch (e) { const a = availabilityFromError(e); return unavailable(kind, subject, title, a.availability, method, a.reason); }
}
export const isSolanaAddress = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

type PriceMap = Record<string, { usd?: number; last_updated_at?: number }>;
async function prices(ids: string[]): Promise<{ map: PriceMap; src: SourceRef | null }> {
  if (!ids.length) return { map: {}, src: null };
  const e = await ctx().cg.simplePrice([...new Set(ids)]);
  const map = e.data as unknown as PriceMap;
  const newest = Object.values(map).map((p) => p.last_updated_at ?? 0).sort().pop();
  return { map, src: { ...cgSrc(e), sourceTimestamp: newest ? iso(newest * 1000) : null } };
}

/** Analysis of one public Solana address: composition (RPC + prices), and, with a CoinGecko key, CoinGecko-computed P&L and recent DEX trades. */
export async function walletIntel(address: string): Promise<{ address: string; findings: Finding[]; generatedAt: string }> {
  const { rpcUrl, rpcIsPublic, env, cgi } = ctx();
  const subject = address;
  const composition = await safe("portfolio.composition", subject, "Wallet composition", "Solana RPC balances × CoinGecko prices", async () => {
    const b = await readWalletTokens(rpcUrl, address);
    const raw = [{ mint: WSOL_MINT, amount: Number(b.lamports) / 1e9 }, ...b.tokens.map((t) => ({ mint: t.mint, amount: t.uiAmount }))];
    const regs = raw.map((r) => ({ ...r, reg: byMint(r.mint) }));
    const verifiedIds = regs.filter((r) => r.reg?.verification === "VERIFIED" && r.reg.coingeckoId).map((r) => r.reg!.coingeckoId!);
    let p: { map: PriceMap; src: SourceRef | null } = { map: {}, src: null };
    let priceErr: string | null = null;
    try { p = await prices(verifiedIds); } catch (e) { priceErr = availabilityFromError(e).availability; }
    const holdings: ValuedHolding[] = regs.map((r) => {
      const verified = r.reg?.verification === "VERIFIED";
      return {
        mint: r.mint, assetId: verified ? r.reg!.id : null, symbol: verified ? r.reg!.symbol : null,
        category: verified ? categoryOf(r.reg!) : "unverified", issuerId: r.reg?.issuerId ?? null, issuerName: r.reg?.issuerId ? ISSUERS[r.reg.issuerId]?.brand ?? null : null,
        amount: r.amount, priceUsd: verified && r.reg!.coingeckoId ? toNum(p.map[r.reg!.coingeckoId]?.usd) : null,
      };
    });
    const sources: SourceRef[] = [{ provider: "solana-rpc", endpoint: `getBalance + getTokenAccountsByOwner${rpcIsPublic ? " (public endpoint)" : ""}`, fetchedAt: iso(b.fetchedAt) }, ...(p.src ? [p.src] : [])];
    const f = walletComposition(subject, holdings, sources);
    if (priceErr) f.caveats.push(`CoinGecko prices unavailable (${priceErr}); holdings listed without value.`);
    return f;
  });
  const keyless = !env.COINGECKO_API_KEY;
  const needKey = (kind: string, title: string) => unavailable(kind, subject, title, "NOT_CONFIGURED", "CoinGecko wallet endpoints (Analyst+)", "Needs a CoinGecko Analyst+ key on this deployment.");
  const [perf, act, xfer] = keyless
    ? [needKey("portfolio.performance", "Trading performance (CoinGecko)"), needKey("portfolio.activity", "Recent DEX trades"), needKey("portfolio.transfers", "Token transfers")]
    : await Promise.all([
      safe("portfolio.performance", subject, "Trading performance (CoinGecko)", "CoinGecko wallet PnL", async () => { const e = await cgi.walletPnl(address, "solana", P1); return walletPerformance(subject, e.data, cgSrc(e)); }),
      safe("portfolio.activity", subject, "Recent DEX trades", "CoinGecko wallet trades", async () => { const e = await cgi.walletTrades("solana", address, P1); return walletActivity(subject, e.data, cgSrc(e), (mint) => byMint(mint)?.symbol ?? null); }),
      safe("portfolio.transfers", subject, "Token transfers", "CoinGecko wallet transfers", async () => { const e = await cgi.walletTransfers("solana", address, P1); return walletTransfers(subject, e.data, cgSrc(e), address); }),
    ]);
  return { address, findings: [composition, perf, act, xfer], generatedAt: new Date().toISOString() };
}

/** Pre-trade check for one asset and size. Optional and advisory: the order panel never waits for it. */
export async function preTrade(assetId: string, side: "buy" | "sell", sizeUsd: number, quotePriceUsd: number | null): Promise<Finding> {
  const a = byId(assetId);
  if (!a) throw Object.assign(new Error(`Unknown asset ${assetId}`), { status: 404 });
  const { cgi, env } = ctx();
  const cat = categoryOf(a);
  const sources: SourceRef[] = [];
  let pools: unknown = null, refPriceUsd: number | null = null, refAt: string | null = null, top10Pct: number | null = null, authorities: { mint: string | null; freeze: string | null } | null = null;
  const errs: string[] = [];
  await Promise.all([
    (async () => { try { const e = await cgi.tokenPools("solana", a.mint, P1); pools = e.data; sources.push(cgSrc(e, "geckoterminal")); } catch (e) { errs.push(`pools: ${availabilityFromError(e).availability}`); } })(),
    (async () => {
      if (!a.coingeckoId) { errs.push("reference price: ASSET_UNSUPPORTED (no CoinGecko id)"); return; }
      try { const p = await prices([a.coingeckoId]); refPriceUsd = toNum(p.map[a.coingeckoId]?.usd); refAt = p.src?.sourceTimestamp ?? null; if (p.src) sources.push(p.src); } catch (e) { errs.push(`reference price: ${availabilityFromError(e).availability}`); }
    })(),
    (async () => {
      if (!env.COINGECKO_API_KEY || a.mint === WSOL_MINT) return; // token info: one extra call, only with a key; wrapped SOL distribution is not SOL's.
      try {
        const e = await cgi.tokenInfo("solana", a.mint, P1); const at = (e.data as any)?.data?.attributes ?? {};
        top10Pct = toNum(at.holders?.distribution_percentage?.top_10); authorities = { mint: at.mint_authority ?? null, freeze: at.freeze_authority ?? null }; sources.push(cgSrc(e, "geckoterminal"));
      } catch (e) { errs.push(`token info: ${availabilityFromError(e).availability}`); }
    })(),
  ]);
  const f = preTradeAssessment({ subject: a.id, symbol: a.symbol, mint: a.mint, category: cat, side, sizeUsd, pools, refPriceUsd, refAt, quotePriceUsd, top10Pct, authorities, usSessionOpen: cat === "tokenized_equity" ? usEquitySessionOpen(Date.now()) : null, sources });
  if (errs.length) f.caveats.push(...errs.map((x) => `Input unavailable: ${x}`));
  return f;
}
