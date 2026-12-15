import "server-only";
import { byCoingeckoId, byMint } from "@axior/asset-registry";
import { availabilityFromError, capabilityMatrix, jupTokenRow, type Capability, type JupToken } from "@axior/intelligence";
import { decodeMint } from "@axior/solana/token2022";
import { readAccounts } from "@axior/solana/read";
import { PublicKey } from "@solana/web3.js";
import { OhlcvSchema } from "@axior/coingecko";
import { closedCandles, researchFeeds, researchPool, tokenEvidence, type ResearchPool } from "./pool-research";
import { ctx } from "./context";
import { queueJupiter } from "./jupiter";

/** Jupiter Tokens V2 shares Swap's rate bucket. A listing alone cannot establish token safety. */
const JUP = "https://api.jup.ag/tokens/v2/search";
const jupCache = new Map<string, { at: number; rows: JupToken[] }>();
const pending = new Map<string, ReturnType<typeof fetchTokens>>();
export async function jupiterSearch(query: string): Promise<{ rows: JupToken[]; fetchedAt: number; error?: string }> {
  const q = query.trim().slice(0, 64);
  const hit = jupCache.get(q);
  if (hit && Date.now() - hit.at < 5 * 60_000) return { rows: hit.rows, fetchedAt: hit.at };
  const active = pending.get(q);
  if (active) return active;
  // Avoid a typeahead backlog delaying interactive swap quotes.
  if (pending.size >= 3) return { rows: [], fetchedAt: Date.now(), error: "Jupiter search is busy. Try again shortly." };
  const work = fetchTokens(q).finally(() => pending.delete(q));
  pending.set(q, work);
  return work;
}

async function fetchTokens(q: string) {
  try {
    const r = await queueJupiter((apiKey) => fetch(`${JUP}?query=${encodeURIComponent(q)}`, {
      signal: AbortSignal.timeout(6000), headers: { accept: "application/json", ...(apiKey ? { "x-api-key": apiKey } : {}) },
    }));
    if (!r.ok) return { rows: [], fetchedAt: Date.now(), error: `Jupiter Tokens V2 HTTP ${r.status}` };
    const raw = (await r.json()) as unknown;
    const rows = (Array.isArray(raw) ? raw : []).slice(0, 20).map(jupTokenRow).filter((x): x is JupToken => !!x);
    jupCache.set(q, { at: Date.now(), rows });
    if (jupCache.size > 500) jupCache.delete(jupCache.keys().next().value!);
    return { rows, fetchedAt: Date.now() };
  } catch (e) { return { rows: [], fetchedAt: Date.now(), error: `Jupiter Tokens V2 unavailable (${(e as Error).name})` }; }
}

/** A Solana mint: exactly 32 bytes of base58 on the curve or off (mints are usually off-curve PDAs or keypairs; both valid). */
export function validMint(s: string): boolean {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false;
  try { return new PublicKey(s).toBytes().length === 32; } catch { return false; }
}

export interface SolanaResearch {
  mint: string;
  identity: { symbol: string | null; name: string | null; decimals: number | null; source: string };
  registry: { id: string; symbol: string; verified: boolean } | null;
  jupiter: JupToken | null; jupiterError: string | null;
  onchain: { program: string | null; decimals: number; supply: string; mintAuthority: string | null; freezeAuthority: string | null; extensions: string[]; readAt: string } | { error: string };
  coingeckoCoinId: string | null;
  evidence: ReturnType<typeof tokenEvidence>;
  evidenceError: string | null;
  pool: ResearchPool | null;
  poolError: string | null;
  candles: { t: number; o: number; h: number; l: number; c: number; v: number }[]; candleSource: string | null; candleNote: string; candleAt?: number; candleStale?: boolean;
  capabilities: Capability[];
  mismatches: string[];
}

export async function solanaResearch(mint: string, requested?: string): Promise<SolanaResearch | null> {
  if (!validMint(mint) || (requested !== undefined && requested !== "top" && !validMint(requested))) return null;
  const c = ctx();
  const reg = byMint(mint);
  const { cg, cgi } = researchFeeds(c);
  // Token-level history is gated. Public GeckoTerminal can still return verified pool history.
  const poolChoice = requested ?? (c.flags.coingeckoPlan === "keyless" ? "top" : undefined);
  const selected = poolChoice ? researchPool(cg, cgi, mint, poolChoice) : Promise.resolve(null);
  const [jup, acc, info, selection, ohlcv] = await Promise.allSettled([
    jupiterSearch(mint),
    readAccounts(c.rpcUrl, [mint]),
    cgi.tokenInfo("solana", mint, { priority: "P1" }),
    selected,
    poolChoice
      ? selected.then((p) => p ? cg.onchainPoolOhlcv("solana", p.address, "hour", 1, 120) : null)
      : c.cgi.tokenOhlcv("solana", mint, "day", 120, { priority: "P1" }),
  ]);
  const pool = selection.status === "fulfilled" ? selection.value : null;
  const poolError = !poolChoice || pool ? null : selection.status === "rejected"
    ? `Could not verify the selected pool (${availabilityFromError(selection.reason).availability}).`
    : poolChoice === "top" ? "No matching base mint in the returned pools." : "CoinGecko could not confirm this mint as the pool’s base token.";
  const j = jup.status === "fulfilled" ? jup.value.rows.find((r) => r.mint === mint) ?? null : null;
  const jErr = jup.status === "fulfilled" ? jup.value.error ?? (j ? null : "Jupiter Tokens V2 returned no exact match for this mint.") : "Jupiter Tokens V2 unavailable.";
  let onchain: SolanaResearch["onchain"];
  const raw = acc.status === "fulfilled" ? acc.value[0] : null;
  if (!raw) onchain = { error: acc.status === "rejected" ? "RPC read failed." : "No account at this address (not a mint)." };
  else { try { const m = decodeMint(raw.data); onchain = { program: raw.owner, decimals: m.decimals, supply: m.supply, mintAuthority: m.mintAuthority, freezeAuthority: m.freezeAuthority, extensions: m.extensions, readAt: new Date().toISOString() }; } catch { onchain = { error: "Account is not a token mint." }; } }
  const evidence = info.status === "fulfilled" ? tokenEvidence(info.value, mint) : null;
  const infoAttrs = info.status === "fulfilled" && evidence ? info.value.data.data.attributes : null;
  const evidenceError = info.status === "rejected" ? availabilityFromError(info.reason).availability : !evidence ? "Mint mismatch" : null;
  const cgId = (reg?.coingeckoId ?? (typeof infoAttrs?.coingecko_coin_id === "string" ? infoAttrs.coingecko_coin_id : null)) as string | null;
  const history = ohlcv.status === "fulfilled" ? ohlcv.value : null;
  const parsed = OhlcvSchema.safeParse(history?.data);
  const candles = closedCandles(parsed.data?.data.attributes.ohlcv_list ?? [], pool ? 3600_000 : 86400_000, Date.now());
  const ohlcvErr = ohlcv.status === "rejected" ? availabilityFromError(ohlcv.reason) : null;
  const mismatches: string[] = [];
  const oc = "error" in onchain ? null : onchain;
  if (j?.decimals != null && oc && j.decimals !== oc.decimals) mismatches.push(`Decimals differ: Jupiter ${j.decimals}, on-chain ${oc.decimals}. On-chain value used.`);
  if (j?.tokenProgram && oc?.program && j.tokenProgram !== oc.program) mismatches.push("Token program differs between Jupiter and the on-chain owner. On-chain value used.");
  if (reg && oc && reg.decimals !== oc.decimals) mismatches.push(`Registry decimals ${reg.decimals} ≠ on-chain ${oc.decimals}.`);
  const discoveredBy = [...(reg ? ["AXIOR registry"] : []), ...(j ? ["Jupiter Tokens V2"] : []), ...(infoAttrs ? ["CoinGecko onchain token info"] : []), ...(oc ? ["Solana RPC mint account"] : [])];
  return {
    mint,
    identity: { symbol: reg?.symbol ?? j?.symbol ?? (infoAttrs?.symbol as string | undefined) ?? null, name: reg?.name ?? j?.name ?? (infoAttrs?.name as string | undefined) ?? null, decimals: oc?.decimals ?? j?.decimals ?? null, source: reg ? "AXIOR registry" : j ? "Jupiter Tokens V2" : infoAttrs ? "CoinGecko onchain" : "mint account only" },
    registry: reg ? { id: reg.id, symbol: reg.symbol, verified: reg.verification === "VERIFIED" } : null,
    jupiter: j, jupiterError: jErr,
    onchain, coingeckoCoinId: cgId, evidence, evidenceError, pool, poolError,
    candles, candleAt: history?.fetchedAt, candleStale: history?.cacheStatus==="STALE"||!!pool?.stale, candleSource: history && candles.length ? `${pool?.provider ?? "CoinGecko"} · ${pool ? "selected pool" : "top pool"} · USD · ${history.cacheStatus === "STALE" ? "stale · " : ""}fetched ${new Date(history.fetchedAt).toISOString().slice(0, 16).replace("T", " ")} UTC` : null,
    candleNote: candles.length ? `${candles.length} closed ${pool ? "hourly" : "daily"} candles. Gaps may reflect intervals without swaps.` : ohlcvErr ? `Candle history unavailable (${ohlcvErr.availability}).` : "No valid closed candles returned.",
    capabilities: capabilityMatrix({ discoveredBy, marketData: !!(j?.usdPrice ?? candles.length), candles: candles.length > 0, registry: reg ? { verified: reg.verification === "VERIFIED", tradable: reg.verification === "VERIFIED", demo: reg.verification === "VERIFIED" } : null, mint: oc ? { program: oc.program, extensions: oc.extensions, mintAuthority: oc.mintAuthority, freezeAuthority: oc.freezeAuthority } : null, network: "solana", jupiterListed: !!j }),
    mismatches,
  };
}

export interface CoinResearch {
  id: string; name: string; symbol: string; rank: number | null; price: number | null; mcap: number | null; vol24h: number | null; ch24h: number | null; ch7d: number | null; updatedAt: string | null;
  solanaMint: string | null; registry: { id: string; symbol: string; verified: boolean } | null;
  capabilities: Capability[]; fetchedAt: number; candleAt?: number; candleStale?: boolean;
  candles: { t: number; o: number; h: number; l: number; c: number; v: number }[]; candleSource: string | null; candleNote: string;
}

export async function coinResearch(id: string): Promise<CoinResearch | null> {
  if (!/^[a-z0-9-]{1,80}$/.test(id)) return null;
  const c = ctx();
  const [mk, det, oh] = await Promise.allSettled([c.cg.coinsMarkets({ ids: id, per_page: 1, price_change_percentage: "24h,7d" }), c.cg.coinDetail(id), c.cg.coinOhlc(id, 30)]);
  const now = Date.now();
  // CoinGecko OHLC timestamps are candle close times; keep closed 4h candles only.
  const candles = (oh.status === "fulfilled" ? oh.value.data : []).map(([t, o, h, l, cl]) => ({ t: t - 4 * 3600_000, o, h, l, c: cl, v: 0 }))
    .filter((x) => [x.o, x.h, x.l, x.c].every((y) => Number.isFinite(y) && y > 0) && x.t + 4 * 3600_000 <= now);
  const row = mk.status === "fulfilled" ? mk.value.data[0] : undefined;
  if (!row && det.status === "rejected") {
    const av = availabilityFromError(det.reason);
    if (av.availability === "ASSET_UNSUPPORTED") return null;
    throw det.reason;
  }
  const d = det.status === "fulfilled" ? det.value.data : null;
  const solanaMint = d?.platforms?.solana && validMint(d.platforms.solana) ? d.platforms.solana : null;
  const reg = byCoingeckoId(id) ?? (solanaMint ? byMint(solanaMint) : undefined);
  const r = row as (typeof row & { price_change_percentage_7d_in_currency?: number | null }) | undefined;
  return {
    id, name: r?.name ?? d?.name ?? id, symbol: (r?.symbol ?? d?.symbol ?? "").toUpperCase(), rank: r?.market_cap_rank ?? null, price: r?.current_price ?? null, mcap: r?.market_cap ?? null, vol24h: r?.total_volume ?? null,
    ch24h: r?.price_change_percentage_24h ?? null, ch7d: r?.price_change_percentage_7d_in_currency ?? null, updatedAt: r?.last_updated ?? null,
    solanaMint, registry: reg ? { id: reg.id, symbol: reg.symbol, verified: reg.verification === "VERIFIED" } : null,
    capabilities: capabilityMatrix({ discoveredBy: ["CoinGecko"], marketData: r?.current_price != null, candles: candles.length > 0, registry: reg ? { verified: reg.verification === "VERIFIED", tradable: reg.verification === "VERIFIED", demo: reg.verification === "VERIFIED" } : null, network: solanaMint ? "solana" : "global" }),
    fetchedAt: mk.status === "fulfilled" ? mk.value.fetchedAt : Date.now(),
    candleAt: oh.status === "fulfilled" ? oh.value.fetchedAt : undefined, candleStale: oh.status === "fulfilled" && oh.value.cacheStatus === "STALE",
    candles, candleSource: candles.length ? "CoinGecko /coins/{id}/ohlc (30 days, 4h, global aggregate USD)" : null,
    candleNote: candles.length ? `${candles.length} closed 4h candles (CoinGecko global aggregate, not a Solana pool).` : oh.status === "rejected" ? `No candle history: ${availabilityFromError(oh.reason).reason}` : "No candle history returned; no chart is drawn.",
  };
}
