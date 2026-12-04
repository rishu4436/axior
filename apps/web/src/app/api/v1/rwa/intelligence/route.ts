import { NextResponse } from "next/server";
import { getRwaIntelligence } from "@/server/rwa-intel";
import { fail } from "@/server/respond";

export const dynamic = "force-dynamic";

/** Issuer profile, on-chain Token-2022 controls, collateral eligibility and the (gated) premium/discount for each registry xStock. */
export async function GET() {
  try {
    const d = await getRwaIntelligence();
    return NextResponse.json({
      ok: true,
      data: d,
      meta: {
        source: "solana-rpc (Token-2022 mints, Pyth push accounts) + jupiter-lend + kamino",
        fetchedAt: d.fetchedAt,
        freshnessPolicy: "server cache 60 s; premium only when underlying, ratio and token price are each ≤ 15 min old and within 5 min of each other",
        notes: ["Pyth Hermes now returns 401 without an API key; AXIOR reads Pyth's public on-chain push accounts instead. When those accounts are not being updated, the premium stays BLOCKED."],
      },
    }, { headers: { "cache-control": "public, s-maxage=30, stale-while-revalidate=60" } });
  } catch (e) {
    return fail(e);
  }
}
