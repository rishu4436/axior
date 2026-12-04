import type { NextRequest } from "next/server";
import { normalizeDerivative } from "@axior/coingecko";
import { ctx } from "@/server/context";
import { fail, fromCg } from "@/server/respond";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const u = req.nextUrl.searchParams.get("underlying")?.toUpperCase();
  try {
    const env = await ctx().cg.derivatives();
    return fromCg(env, (rows) => rows.filter((r) => r.contract_type === "perpetual").map(normalizeDerivative).filter((r) => !u || r.underlying === u),
      "CoinGecko derivatives ~2 min",
      ["CoinGecko reports funding_rate in percent per funding period and does not report the period length, so AXIOR does not annualize these values.", "These are centralized and decentralized venue tickers aggregated by CoinGecko; they are not Solana execution venues unless stated."]);
  } catch (e) {
    return fail(e);
  }
}
