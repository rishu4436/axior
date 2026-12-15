import "server-only";
import { indicators } from "@axior/financial-engine";
import { keyLevels } from "@axior/intelligence";
import { unusualMove } from "@/lib/move-evidence";
import { byId } from "@axior/asset-registry";
import type { CoinResearch, SolanaResearch } from "../discovery";
import type { MarketRead } from "@/components/babygecko/market-read";

// Research charts use bucket starts in ms. The levels engine expects closed observations.
export function researchRead(r: CoinResearch | SolanaResearch): MarketRead {
  const global = "id" in r;
  const interval = global ? "4h" : r.pool ? "1h" : "1D";
  const step = { "4h": 14400000, "1h": 3600000, "1D": 86400000 }[interval];
  const fetched = r.candleAt;
  const result: MarketRead = {
    interval,
    levels: null,
    source: global ? "CoinGecko · Global" : (r.pool?.provider ?? "CoinGecko") + " · Pool",
    stale: !!r.candleStale,
  };
  const stable = r.registry && byId(r.registry.id)?.categories.includes("STABLECOIN");
  if (stable) return { ...result, stable: true };
  if (!global && (r.mismatches.length || r.poolError))
    return { ...result, problem: "Pool or token identity checks failed. Verify the mint before using levels." };
  if (!fetched) return result;
  const bars = r.candles
    .filter((c) => c.t + step <= fetched)
    .sort((a, b) => a.t - b.t)
    .slice(-180);
  // Use the contiguous suffix only. Never bridge a missing bucket.
  let start = 0;
  bars.forEach((bar, i) => {
    if (i > 0 && bar.t !== bars[i - 1]!.t + step) start = i;
    if (!(bar.l > 0 && bar.l <= Math.min(bar.o, bar.c) && bar.h >= Math.max(bar.o, bar.c))) start = i + 1;
  });
  const history = bars.slice(start);
  result.move = unusualMove(
    history.map((b) => ({ time: b.t / 1000, open: b.o, high: b.h, low: b.l, close: b.c, volume: global ? null : b.v })),
    step / 1000,
    Math.min(Date.now(), fetched),
  );
  if (history.length < 30)
    return { ...result, problem: "Fewer than 30 consecutive closed bars. No levels computed for this feed." };
  const closes = history.map((b) => b.c);
  const levels = keyLevels(
    global ? r.id : r.mint,
    history.map((b) => [b.t + step, b.o, b.h, b.l, b.c]),
    {
      provider: global || r.pool?.provider !== "GeckoTerminal" ? "coingecko" : "geckoterminal",
      endpoint: global ? "/coins/{id}/ohlc" : "Solana OHLCV",
      fetchedAt: new Date(fetched).toISOString(),
    },
    { timeframe: interval },
  );
  return { ...result, levels: levels.value, sma: indicators.sma(closes, 20).at(-1), rsi: indicators.rsi(closes, 14).at(-1) };
}
