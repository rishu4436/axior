import { verifiedAssets, type AssetRecord } from "@axior/asset-registry";
import type { AssetRef, CatalogEntry } from "./types";

const EXTRA_ALIASES: Record<string, string[]> = {
  sol: ["solana"], jup: ["jupiter"], bonk: [], jto: ["jito"], pyth: ["pyth network"], ray: ["raydium"], wif: ["dogwifhat", "dog wif hat"],
  jitosol: ["jito sol", "jito staked sol"], msol: ["marinade sol", "marinade staked sol"], usdc: ["usd coin"], usdt: ["tether"],
  nvdax: ["nvidia", "nvda"], tslax: ["tesla", "tsla"], aaplx: ["apple", "aapl"], spyx: ["s&p 500", "sp500", "spy"], qqqx: ["nasdaq 100", "qqq"],
  googlx: ["alphabet", "google", "googl"], msftx: ["microsoft", "msft"], coinx: ["coinbase"],
};

function kindOf(a: AssetRecord): CatalogEntry["kind"] {
  if (a.categories.includes("TOKENIZED_SECURITY")) return "rwa";
  if (a.categories.includes("NATIVE")) return "native";
  if (a.categories.includes("TOKEN_2022")) return "token2022";
  return "spl";
}

/** Global reference assets BabyGecko can describe from CoinGecko market data but that are NOT tradable in AXIOR. Native BTC/ETH, not wrapped forms. */
const GLOBAL: CatalogEntry[] = [
  { canonicalId: "cg:bitcoin", symbol: "BTC", name: "Bitcoin (native)", aliases: ["bitcoin", "btc"], coinId: "bitcoin", kind: "global", tradable: false },
  { canonicalId: "cg:ethereum", symbol: "ETH", name: "Ethereum (native)", aliases: ["ethereum", "eth", "ether"], coinId: "ethereum", kind: "global", tradable: false },
];

let cached: CatalogEntry[] | null = null;
/** The default catalog: AXIOR's verified registry plus a short list of global reference assets. Canonical IDs, never tickers, are keys. */
export function defaultCatalog(): CatalogEntry[] {
  if (cached) return cached;
  const reg = verifiedAssets().map((a): CatalogEntry => ({
    canonicalId: `solana:${a.mint}`, symbol: a.symbol, name: a.name, aliases: [a.id, a.symbol.toLowerCase(), a.name.toLowerCase(), ...(EXTRA_ALIASES[a.id] ?? [])],
    mint: a.mint, coinId: a.coingeckoId ?? undefined, kind: kindOf(a), tradable: a.id !== "usdc" && a.id !== "usdt", registryId: a.id,
  }));
  cached = [...reg, ...GLOBAL];
  return cached;
}

export function toRef(e: CatalogEntry): AssetRef {
  return { chain: e.kind === "global" ? "global" : "solana", kind: e.kind, canonicalId: e.canonicalId, symbol: e.symbol, name: e.name, ...(e.mint ? { mint: e.mint } : {}), ...(e.coinId ? { coinId: e.coinId } : {}) };
}
export function byRegistryId(id: string, cat: CatalogEntry[] = defaultCatalog()): CatalogEntry | undefined { return cat.find((e) => e.registryId === id); }
export function byCanonical(id: string, cat: CatalogEntry[] = defaultCatalog()): CatalogEntry | undefined { return cat.find((e) => e.canonicalId === id); }
