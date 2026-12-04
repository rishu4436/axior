/**
 * Discover Pyth feeds for every registry xStock: the underlying US equity price, the xStock redemption rate
 * (shares per token) and the xStock USD price. Feed metadata comes from Hermes `/v2/price_feeds` (public);
 * each feed's on-chain push account is derived and verified to exist and be owned by the Pyth receiver.
 * Output: packages/asset-registry/src/pyth-feeds.json (committed, reviewable).
 */
import { writeFileSync } from "node:fs";
import { verifiedAssets } from "../packages/asset-registry/src/index";
import { decodePriceUpdateV2, getMultipleAccounts, pythPushFeedAccount } from "../packages/solana/src/index";

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
type Feed = { id: string; attributes: { symbol: string; asset_type: string; description?: string } };
const all: Feed[] = await (await fetch("https://hermes.pyth.network/v2/price_feeds")).json();
const bySymbol = new Map(all.map((f) => [f.attributes.symbol, f]));
const out: Record<string, unknown> = {};
for (const a of verifiedAssets().filter((x) => x.categories.includes("TOKENIZED_SECURITY"))) {
  const t = a.underlying?.split(":")[1];
  if (!t) continue;
  const want = { equity: `Equity.US.${t}/USD`, redemptionRate: `Crypto.${t}X/${t}.RR`, tokenUsd: `Crypto.${t}X/USD` } as const;
  const feeds: Record<string, { symbol: string; id: string; account: string; verifiedOnChain: boolean; sample?: { price: number; publishTime: number } }> = {};
  for (const [k, sym] of Object.entries(want)) {
    const f = bySymbol.get(sym);
    if (!f) continue;
    const account = pythPushFeedAccount(f.id);
    const [acc] = await getMultipleAccounts(RPC, [account]);
    let verifiedOnChain = false, sample;
    if (acc) {
      try {
        const p = decodePriceUpdateV2(acc.owner, acc.data);
        verifiedOnChain = p.feedId === f.id;
        sample = { price: p.price, publishTime: p.publishTime };
      } catch { /* not a receiver account */ }
    }
    feeds[k] = { symbol: sym, id: f.id, account, verifiedOnChain, sample };
  }
  out[a.id] = { symbol: a.symbol, underlying: a.underlying, feeds };
  console.log(a.symbol, Object.entries(feeds).map(([k, f]) => `${k}:${f.verifiedOnChain ? "✓" : "✗"}`).join(" "));
}
writeFileSync("packages/asset-registry/src/pyth-feeds.json", JSON.stringify({ generatedAt: new Date().toISOString(), source: "hermes.pyth.network/v2/price_feeds + on-chain Pyth push accounts", rpc: RPC.replace(/api-key=[^&]+/, "api-key=***"), assets: out }, null, 2) + "\n");
