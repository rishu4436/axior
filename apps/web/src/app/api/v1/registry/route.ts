import { allAssets, REGISTRY_GENERATED_AT } from "@axior/asset-registry";
import { ok } from "@/server/respond";
export async function GET() {
  return ok(allAssets(), { source: "axior:asset-registry (CoinGecko /coins/{id} × Jupiter /tokens/v2)", fetchedAt: Date.parse(REGISTRY_GENERATED_AT), freshnessPolicy: "Re-verified with `pnpm registry:verify`" }, { sMaxAge: 300 });
}
