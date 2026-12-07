import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isSolanaAddress, walletIntel } from "@/server/intel/portfolio";
import { badRequest, fail } from "@/server/respond";

export const dynamic = "force-dynamic";

/** Read-only wallet analysis for one public Solana address: composition, CoinGecko P&L, recent DEX trades. */
export async function GET(req: NextRequest) {
  const address = (req.nextUrl.searchParams.get("address") ?? "").trim();
  if (!isSolanaAddress(address)) return badRequest("address must be a Solana address (base58, 32–44 chars)");
  try { return NextResponse.json({ ok: true, data: await walletIntel(address) }, { headers: { "cache-control": "private, max-age=30" } }); }
  catch (e) { return fail(e); }
}
