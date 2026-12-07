import { indicators } from "@axior/financial-engine";
const { atr, bollinger, historicalVolatility, macd, rsi, sma } = indicators;
import { finding, m, type Finding, type SourceRef } from "../envelope";

const last = <T>(a: T[]): T | undefined => a[a.length - 1];

/**
 * Descriptive technical state from daily OHLC [t, o, h, l, c]. These are measurements, not trading signals.
 * Crypto trades 24/7, so 365 periods/year are used for volatility.
 */
export function technicals(subject: string, ohlc: [number, number, number, number, number][], source: SourceRef, opts: { tokenizedEquity?: boolean; closesOnly?: boolean } = {}): Finding {
  const rows = [...ohlc].filter((r) => r.every(Number.isFinite)).sort((a, b) => a[0] - b[0]);
  if (rows.length < 30) return finding({ kind: "technicals.daily", subject, title: "Technical state (daily)", value: null, availability: rows.length ? "PARTIAL" : "EMPTY", sources: [source], method: "Needs ≥ 30 daily bars.", caveats: [`Only ${rows.length} daily bars available.`] });
  const closes = rows.map((r) => r[4]);
  const candles = rows.map((r) => ({ t: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: 0 }));
  const c = last(closes)!;
  const s20 = last(sma(closes, 20)) ?? null, s50 = last(sma(closes, 50)) ?? null, s200 = last(sma(closes, 200)) ?? null;
  const r14 = last(rsi(closes, 14)) ?? null;
  const md = macd(closes); const hist = last(md.histogram) ?? null;
  const bb = bollinger(closes, 20, 2); const up = last(bb.upper) ?? null, lo = last(bb.lower) ?? null;
  const pctB = up != null && lo != null && up !== lo ? (c - lo) / (up - lo) : null;
  const a14 = opts.closesOnly ? null : (last(atr(candles as never, 14)) ?? null);
  const hv30 = historicalVolatility(closes.slice(-31), 365);
  const win = closes.slice(-90); let peak = win[0]!, mdd = 0; for (const x of win) { peak = Math.max(peak, x); mdd = Math.min(mdd, x / peak - 1); }
  const ret = (n: number) => (closes.length > n ? (c / closes[closes.length - 1 - n]! - 1) * 100 : null);
  const value = {
    close: c, sma20: s20, sma50: s50, sma200: s200, rsi14: r14, macdHistogram: hist, bollingerPctB: pctB, atr14Pct: a14 != null ? (a14 / c) * 100 : null,
    realizedVol30dAnnualizedPct: hv30 != null ? hv30 * 100 : null, maxDrawdown90dPct: mdd * 100, return7dPct: ret(7), return30dPct: ret(30), return90dPct: ret(90),
    trend: s50 == null ? null : c > s50 ? (s200 != null && s50 > s200 ? "above SMA50, SMA50 above SMA200" : "above SMA50") : (s200 != null && s50 < s200 ? "below SMA50, SMA50 below SMA200" : "below SMA50"),
    bars: rows.length, from: new Date(rows[0]![0]).toISOString(), to: new Date(last(rows)![0]).toISOString(),
  };
  return finding({
    kind: "technicals.daily", subject, title: "Technical state (daily)", value, availability: s200 == null ? "PARTIAL" : "AVAILABLE", sources: [{ ...source, sourceTimestamp: value.to }],
    method: "Daily OHLC from CoinGecko. SMA(20/50/200), RSI(14, Wilder), MACD(12,26,9), Bollinger(20, 2σ) %B, ATR(14) ÷ close, realized volatility = stdev of daily log returns × √365 over 30 days, max drawdown over 90 days. Formulas: docs/FINANCIAL_MODELS.md.",
    caveats: ["Descriptive measurements, not a forecast or a trading signal.", ...(s200 == null ? ["Fewer than 200 bars: SMA200 unavailable."] : []), ...(opts.closesOnly ? ["Daily closes only (OHLC range not in this plan): ATR unavailable."] : []), ...(opts.tokenizedEquity ? ["Token trades 24/7 while the underlying equity trades in exchange sessions; off-hours moves reflect token venues only."] : [])],
    metrics: [m("Close", c, "price"), m("Trend", value.trend, "text"), m("RSI 14", r14, "ratio"), m("MACD hist", hist, "price"), m("Bollinger %B", pctB, "ratio"), m("ATR 14", value.atr14Pct, "pct"), m("Realized vol 30d", value.realizedVol30dAnnualizedPct, "pct"), m("Max DD 90d", value.maxDrawdown90dPct, "pct"), m("7d", value.return7dPct, "pct"), m("30d", value.return30dPct, "pct")],
    series: [{ label: "Close", unit: "price", points: rows.slice(-120).map((r) => [r[0], r[4]]) }],
  });
}
