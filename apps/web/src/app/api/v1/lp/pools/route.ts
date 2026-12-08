import type { NextRequest } from "next/server";
import { availabilityFromError } from "@axior/intelligence";
import { lpPools } from "@/server/lp";
import { badRequest, ok } from "@/server/respond";

export const dynamic = "force-dynamic";

/** LP planner pools for an exact registry pair: CoinGecko onchain pools + program/fee read from Solana. Research only; nothing here builds a transaction. */
export async function GET(req: NextRequest) {
  const base = (req.nextUrl.searchParams.get("base") ?? "").toLowerCase(), quote = (req.nextUrl.searchParams.get("quote") ?? "usdc").toLowerCase();
  if (!/^[a-z0-9]{2,20}$/.test(base) || !/^[a-z0-9]{2,20}$/.test(quote)) return badRequest("base/quote must be AXIOR asset ids");
  try {
    const r = await lpPools(base, quote);
    if (!r) return badRequest("base and quote must be different verified AXIOR assets");
    return ok(r, { source: "coingecko:/onchain/networks/solana/tokens/{mint}/pools + solana-rpc:getMultipleAccounts", fetchedAt: r.fetchedAt, freshnessPolicy: "pools cached per CoinGecko TTL; fees read on request", notes: r.notes }, { sMaxAge: 120 });
  } catch (e) {
    const a = availabilityFromError(e);
    return ok({ base: null, quote: null, pools: [], fetchedAt: Date.now(), notes: [`Pool data unavailable: ${a.reason}`] }, { source: "coingecko:/onchain/networks/solana/tokens/{mint}/pools", fetchedAt: Date.now(), notes: [a.reason] }, { sMaxAge: 15 });
  }
}
