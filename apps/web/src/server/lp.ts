import "server-only";
import { PublicKey } from "@solana/web3.js";
import { byId, verifiedAssets } from "@axior/asset-registry";
import { POOL_PROGRAMS, raydiumClmmConfigFee, raydiumClmmConfigKey, raydiumCpmmConfigFee, raydiumCpmmConfigKey, raydiumV4Fee, whirlpoolFee, type PoolFee, type PoolModel } from "@axior/solana/pools";
import { readAccounts } from "@axior/solana/read";
import { ctx } from "./context";

export interface LpPool {
  address: string; name: string; dex: string | null; program: string | null; programName: string | null; model: PoolModel;
  /** Pool price as quote per base for the requested pair (inverted when the pool lists it the other way round). */
  price: number | null; inverted: boolean;
  liquidityUsd: number | null; volume24hUsd: number | null; createdAt: string | null;
  fee: PoolFee | null; feeNote: string;
}

const P1 = { priority: "P1" as const };
const num = (x: unknown) => { const n = typeof x === "string" ? Number(x) : typeof x === "number" ? x : NaN; return Number.isFinite(n) ? n : null; };

/** Real pools for an exact base/quote mint pair (CoinGecko onchain token pools), with program and fee read on-chain. Research only. */
export async function lpPools(baseId: string, quoteId: string): Promise<{ base: { id: string; symbol: string; mint: string }; quote: { id: string; symbol: string; mint: string }; pools: LpPool[]; fetchedAt: number; notes: string[] } | null> {
  const b = byId(baseId), q = byId(quoteId);
  if (!b || !q || b.verification !== "VERIFIED" || q.verification !== "VERIFIED" || b.mint === q.mint) return null;
  const c = ctx();
  const notes: string[] = [];
  const env = await c.cgi.tokenPools("solana", b.mint, P1);
  const want = new Set([`solana_${b.mint}`, `solana_${q.mint}`]);
  const rows = env.data.data.filter((p) => { const bt = p.relationships?.base_token?.data?.id, qt = p.relationships?.quote_token?.data?.id; return !!bt && !!qt && bt !== qt && want.has(bt) && want.has(qt); }).slice(0, 8);
  // Program owner + fee from the pool account (and its config account where the fee lives there).
  let accs: Awaited<ReturnType<typeof readAccounts>> = [];
  try { accs = await readAccounts(c.rpcUrl, rows.map((p) => p.attributes.address)); } catch (e) { notes.push(`Solana RPC unavailable (${(e as Error).message}); program and fee not read.`); }
  const cfgKeys = accs.map((a) => { const pg = a ? POOL_PROGRAMS[a.owner] : undefined; const k = a && pg?.feeFrom === "config" ? (pg.id === "raydium-clmm" ? raydiumClmmConfigKey(a.data) : raydiumCpmmConfigKey(a.data)) : null; return k ? new PublicKey(k).toBase58() : null; });
  let cfgs: Awaited<ReturnType<typeof readAccounts>> = [];
  const wanted = [...new Set(cfgKeys.filter((k): k is string => !!k))];
  if (wanted.length) { try { cfgs = await readAccounts(c.rpcUrl, wanted); } catch { notes.push("Fee config accounts could not be read."); } }
  const cfgBy = new Map(wanted.map((k, i) => [k, cfgs[i] ?? null]));
  const pools = rows.map((p, i): LpPool => {
    const a = p.attributes, acc = accs[i] ?? null, prog = acc ? POOL_PROGRAMS[acc.owner] : undefined;
    const inverted = p.relationships?.base_token?.data?.id !== `solana_${b.mint}`;
    const raw = num((a as Record<string, unknown>).base_token_price_quote_token);
    let fee: PoolFee | null = null, feeNote = "";
    if (!acc) feeNote = "Pool account not read; fee unknown.";
    else if (!prog) feeNote = `Program ${acc.owner.slice(0, 6)}… is not modeled; fee and model unknown.`;
    else if (prog.feeFrom === "pool") { fee = prog.id === "orca-whirlpool" ? whirlpoolFee(acc.data) : raydiumV4Fee(acc.data); feeNote = fee ? "" : "Fee field did not decode to a plausible value; unknown."; }
    else if (prog.feeFrom === "config") { const cf = cfgKeys[i] ? cfgBy.get(cfgKeys[i]!) : null; fee = cf ? (prog.id === "raydium-clmm" ? raydiumClmmConfigFee(cf.data) : raydiumCpmmConfigFee(cf.data)) : null; feeNote = fee ? "" : "Fee config not read or implausible; unknown."; }
    else feeNote = prog.model === "DLMM" ? "DLMM fees are dynamic (base + variable by volatility); not decoded." : "Fee not decoded for this program; enter an assumption to model it.";
    return {
      address: a.address, name: a.name, dex: p.relationships?.dex?.data?.id ?? null, program: acc?.owner ?? null, programName: prog?.name ?? null, model: prog?.model ?? "UNSUPPORTED",
      price: raw && raw > 0 ? (inverted ? 1 / raw : raw) : null, inverted,
      liquidityUsd: num(a.reserve_in_usd), volume24hUsd: num(a.volume_usd?.h24), createdAt: a.pool_created_at ?? null, fee, feeNote,
    };
  });
  if (!rows.length) notes.push(`No ${b.symbol}/${q.symbol} pools in CoinGecko's top pools for ${b.symbol}.`);
  return { base: { id: b.id, symbol: b.symbol, mint: b.mint }, quote: { id: q.id, symbol: q.symbol, mint: q.mint }, pools, fetchedAt: env.fetchedAt, notes };
}
export const LP_BASES = () => verifiedAssets().filter((a) => !/^usd/i.test(a.symbol)).map((a) => a.id);
