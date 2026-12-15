import type { Trades } from "@axior/coingecko";
export function flowForMint(input: Trades, mint: string) {
  const trades = input.data
    .flatMap(({ attributes: t }) => {
      const incoming = t.to_token_address === mint,
        outgoing = t.from_token_address === mint;
      const time = Date.parse(t.block_timestamp),
        usd = Number(t.volume_in_usd);
      if (incoming === outgoing || t.is_anomalous || !Number.isFinite(time) || !(usd > 0 && Number.isFinite(usd))) return [];
      const price = Number(incoming ? t.price_to_in_usd : t.price_from_in_usd);
      return [
        {
          time,
          buy: incoming,
          usd,
          price: price > 0 && Number.isFinite(price) ? price : null,
          wallet: t.tx_from_address ?? null,
          tx: t.tx_hash,
          dex: t.pool_dex ?? null,
        },
      ];
    })
    .sort((a, b) => b.time - a.time);
  const buy = trades.filter((t) => t.buy),
    sell = trades.filter((t) => !t.buy);
  const unique = (rows: typeof trades) => new Set(rows.map((t) => t.wallet).filter(Boolean)).size;
  const sum = (rows: typeof trades) => rows.reduce((s, t) => s + t.usd, 0);
  const sorted = trades.map((t) => t.usd).sort((a, b) => a - b);
  return {
    trades,
    buyers: unique(buy),
    sellers: unique(sell),
    buyUsd: sum(buy),
    sellUsd: sum(sell),
    threshold: sorted.length >= 20 ? sorted[Math.ceil(sorted.length * 0.95) - 1] : null,
  };
}

// Match observations in the same UTC hour. Never bridge an absent sample.
export function benchmark(left: number[][], right: number[][], now: number) {
  const series = (points: number[][]) =>
    new Map(
      points.flatMap(([t, p]) => (t && p && t < now && p > 0 && Number.isFinite(p) ? [[Math.floor(t / 3600000), p] as const] : [])),
    );
  const a = series(left),
    b = series(right);
  const x: number[] = [],
    y: number[] = [];
  for (const [t, p] of a) {
    if (!a.has(t - 1) || !b.has(t) || !b.has(t - 1) || t >= Math.floor(now / 3600000)) continue;
    x.push(p / a.get(t - 1)! - 1);
    y.push(b.get(t)! / b.get(t - 1)! - 1);
  }
  const mean = (v: number[]) => v.reduce((s, i) => s + i, 0) / v.length;
  const xm = mean(x),
    ym = mean(y);
  let xx = 0,
    xy = 0,
    yy = 0;
  x.forEach((v, i) => {
    const dx = v - xm,
      dy = y[i]! - ym;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  });
  const correlation = x.length >= 24 && xx * yy > 0 ? xy / Math.sqrt(xx * yy) : null;
  const end = Math.max(...[...a.keys()].filter((t) => b.has(t) && t < Math.floor(now / 3600000)));
  const spread = a.has(end - 24) && b.has(end - 24) ? 100 * (a.get(end)! / a.get(end - 24)! - b.get(end)! / b.get(end - 24)!) : null;
  return { correlation, spread, samples: x.length, asOf: Number.isFinite(end) ? end * 3600000 : null };
}
