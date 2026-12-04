import type { NextRequest } from "next/server";
import { byMint, WSOL_MINT } from "@axior/asset-registry";
import { getWalletBalances } from "@axior/solana";
import { Dec } from "@axior/financial-engine";
import { ctx } from "@/server/context";
import { badRequest, fail, ok } from "@/server/respond";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return badRequest("Not a Solana address (EVM addresses are not accepted)");
  try {
    const c = ctx();
    const b = await getWalletBalances(c.rpcUrl, address);
    const holdings = [
      { mint: WSOL_MINT, native: true, amountAtomic: b.lamports.toString(), decimals: 9, uiAmountString: Dec.fromAtomic(b.lamports, 9).toString() },
      ...b.tokens.map((t) => ({ mint: t.mint, native: false, amountAtomic: t.amountAtomic, decimals: t.decimals, uiAmountString: t.uiAmountString, programId: t.programId })),
    ].map((h) => {
      const reg = byMint(h.mint);
      return { ...h, assetId: reg?.id ?? null, symbol: reg?.symbol ?? null, coingeckoId: reg?.coingeckoId ?? null, verified: reg?.verification === "VERIFIED" };
    });
    return ok({ address, holdings, unverifiedCount: holdings.filter((h) => !h.verified).length }, { source: `solana-rpc:mainnet-beta${c.rpcIsPublic ? " (public endpoint)" : ""}`, fetchedAt: b.fetchedAt, freshnessPolicy: "Fetched on demand at confirmed commitment" }, { sMaxAge: 0 });
  } catch (e) {
    return fail(e);
  }
}
