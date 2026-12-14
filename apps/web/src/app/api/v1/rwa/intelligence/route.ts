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
        freshnessPolicy: "The server caches results for up to 60 seconds within one US equity session. Premiums require an in-session Pyth equity reference, current mint share ratio and token price, each at most 15 minutes old. Prices must be within 5 minutes of each other.",
        notes: [
          "The reference uses the latest eligible Pyth equity quote multiplied by the mint ScaledUiAmount multiplier.",
          "The token mark uses the freshest eligible CoinGecko or Pyth quote. CoinGecko wins a tie.",
          "The premium is withheld outside the scheduled session, including exchange holidays and early closes.",
        ],
      },
    }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return fail(e);
  }
}
