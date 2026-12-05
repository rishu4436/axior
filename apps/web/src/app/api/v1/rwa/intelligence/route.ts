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
        source: d.hermes.configured ? "pyth-hermes + coingecko:simple/price + solana-rpc (Token-2022 mints) + jupiter-lend + kamino" : "solana-rpc (Token-2022 mints, Pyth push accounts) + jupiter-lend + kamino",
        fetchedAt: d.fetchedAt,
        hermes: d.hermes,
        freshnessPolicy: "server cache 60 s; premium only when the Pyth equity reference, mint shares-per-token and the token price are each ≤ 15 min old and within 5 min of each other. Equity quotes older than that outside US regular hours are labelled MARKET_CLOSED; the last close is never used.",
        notes: [
          "Preferred reference: Pyth Hermes Equity.US.<T>/USD (Authorization: Bearer, server-side) × the mint ScaledUiAmount multiplier.",
          "Preferred token price: CoinGecko simple/price of the Solana xStock, falling back to Hermes Crypto.<T>X/USD, then the on-chain push account.",
          "Without a Hermes key, or when the equity feed is stale/wide-confidence, the premium stays BLOCKED rather than fabricated.",
        ],
      },
    }, { headers: { "cache-control": "public, s-maxage=30, stale-while-revalidate=60" } });
  } catch (e) {
    return fail(e);
  }
}
