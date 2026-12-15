import { indicators, type Candle } from "@axior/financial-engine";
import { fmtUsd } from "../../lib/format";
import { projection, type Plan } from "../trade/chart-model";
import type { Feed } from "../trade/ChartCanvas";

export interface PlanInput {
  data?: Feed;
  fetchedAt?: number;
  stale: boolean;
  now: number;
  futures: boolean;
  capital: number;
  riskPct: number;
}
export interface Evidence {
  label: string;
  text: string;
  pass: boolean;
}
export interface Analysis {
  state: "unavailable" | "wait" | "ready";
  headline: string;
  next: string;
  checks: Evidence[];
  closeTime?: number;
  plan?: Plan;
  why: { label: string; value: string; reason: string }[];
}
const price = (x: number) =>
  x > 0 && x < 0.00001 ? "$" + x.toPrecision(5) : fmtUsd(x, { dp: Math.min(10, Math.max(2, 5 - Math.floor(Math.log10(x)))) });
export const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const windowSize = 60;
const hurdle = 1.5;
function blocked(headline: string, next: string): Analysis {
  return { state: "unavailable", headline, next, checks: [], why: [] };
}

// Pivots require two closed neighbours on each side. The signal bar is never its own evidence.
function pivots(history: Candle[], high: boolean) {
  const field = high ? "high" : "low";
  return history.flatMap((c, i) => {
    if (i < 2 || i + 2 >= history.length) return [];
    const level = c[field];
    if (![-2, -1, 1, 2].every((j) => (high ? level > history[i + j]![field] : level < history[i + j]![field]))) return [];
    // Retire levels broken by subsequent closes.
    if (history.slice(i + 1).some((x) => (high ? x.close > level : x.close < level))) return [];
    return [{ level, time: c.time }];
  });
}

/** Deterministic, chart-local research. This has no access to orders, wallets or execution. */
export function assessPlan(input: PlanInput): Analysis {
  const { data, now, stale, fetchedAt, capital, riskPct, futures } = input;
  const seconds = data?.seconds;
  if (!data?.candles.length || !seconds || seconds <= 0 || !Number.isSafeInteger(seconds))
    return blocked("No usable price history.", "Load a chart with a known candle interval.");

  if (!data.candles.some((c) => c.volume != null))
    return blocked(
      "Global OHLC has no per-candle volume.",
      "Choose a Solana pool interval to confirm activity. Rolling 24h turnover cannot confirm a candle.",
    );
  if (
    !fetchedAt ||
    !Number.isFinite(now) ||
    !Number.isFinite(fetchedAt) ||
    stale ||
    data.pool?.stale ||
    now - fetchedAt > 300000 ||
    fetchedAt > now + 10000
  )
    return blocked("The chart feed is stale or its timestamp is missing.", "Refresh the feed before evaluating another setup.");
  // A cached forming bar cannot become a closed observation just because the local clock advanced.
  const cutoff = Math.min(fetchedAt, now);
  const history = data.candles.filter((c) => (c.time + seconds) * 1000 <= cutoff).slice(-windowSize - 1);
  const signal = history.pop();
  if (!signal || history.length < windowSize)
    return blocked(
      "Only " + (history.length + Number(!!signal)) + " closed candles available.",
      "Use an interval with at least 61 completed candles.",
    );
  const closeTime = (signal.time + seconds) * 1000;
  if (signal.time % seconds !== (seconds === 604800 ? 345600 : 0))
    return blocked("Misaligned candle timestamps.", "Wait for a verified UTC bucket.");
  if (now >= closeTime + seconds * 1000)
    return blocked("The latest completed candle is missing.", "Wait for the next provider refresh.");
  const sequence = [...history, signal];
  const present = new Set(sequence.map(c => c.time));
  const missing = sequence.filter((_, i) => !present.has(signal.time - i * seconds)).length;
  if (missing) return blocked(
    missing + " of 61 required candles missing.",
    "Try a longer interval or check daily levels. Missing candles are never filled in.",
  );
  if (
    sequence.some(
      (c, i) =>
        !Number.isSafeInteger(c.time) ||
        c.time <= 0 ||
        c.time !== signal.time - (windowSize - i) * seconds ||
        ![c.open, c.high, c.low, c.close, c.volume].every(Number.isFinite) ||
        c.low <= 0 ||
        c.high < Math.max(c.open, c.close) ||
        c.low > Math.min(c.open, c.close) ||
        !(c.volume! > 0),
    )
  )
    return blocked(
      "Invalid prices, timestamps or missing turnover in the last 61 candles.",
      "Try a more liquid pool or a longer interval. Missing observations are never filled in.",
    );
  const closes = sequence.map((c) => c.close);
  const atr = indicators.atr(sequence, 14).at(-1);
  const ema = indicators.ema(closes, 20).at(-1);
  const rsi = indicators.rsi(closes, 14).at(-1);
  if (!atr || ema == null || rsi == null || ![atr, ema, rsi].every(Number.isFinite))
    return blocked("No measurable volatility or momentum.", "Wait for usable price movement.");
  const avg = history.slice(-20).reduce((v, c) => v + c.volume!, 0) / 20;
  const rv = signal.volume! / avg;
  const entry = signal.close;
  const down = signal.close < signal.open;
  const short = futures && down;
  const sign = short ? -1 : 1;
  const defense = short ? "resistance" : "support",
    opposing = short ? "support" : "resistance";
  const wick = short ? signal.high : signal.low;
  const nearest = (a: { level: number }, b: { level: number }) => Math.abs(a.level - entry) - Math.abs(b.level - entry);
  const levels = pivots(history, short)
    .filter((p) => (entry - p.level) * sign > 0)
    .sort(nearest);
  const tested = levels
    .filter((p) => Math.abs(wick - p.level) <= 0.4 * atr)
    .sort((a, b) => Math.abs(wick - a.level) - Math.abs(wick - b.level))[0];
  const barrier = pivots(history, !short)
    .filter((p) => (p.level - entry) * sign > 0)
    .sort(nearest)[0];
  const checks: Evidence[] = [];
  const add = (pass: boolean, label: string, text: string) => checks.push({ pass, label, text });
  add(
    signal.close !== signal.open && (!down || futures),
    "Direction",
    signal.close === signal.open
      ? "The candle closed flat. Wait for a directional close."
      : down && !futures
        ? "The bar closed lower. Spot plans require a bullish bounce."
        : (short ? "Bearish" : "Bullish") + " close at " + price(entry) + " vs open " + price(signal.open) + ".",
  );
  add(
    !!tested,
    "Retest",
    tested
      ? "The " +
          (short ? "high" : "low") +
          " of " +
          price(wick) +
          " tested " +
          defense +
          " at " +
          price(tested.level) +
          " and closed back " +
          (short ? "below" : "above") +
          " it."
      : levels.length
        ? "No test within 0.4 ATR of a confirmed " + defense + " pivot. Nearest " + price(levels[0]!.level) + "."
        : "No unbroken " + defense + " pivot in 60 prior bars.",
  );
  add(
    (entry - ema) * sign > 0 && (rsi - 50) * sign > 0,
    "Momentum",
    "EMA 20 " +
      price(ema) +
      " · RSI 14 " +
      rsi.toFixed(1) +
      ". Require price " +
      (short ? "below" : "above") +
      " EMA and RSI " +
      (short ? "below" : "above") +
      " 50.",
  );
  add(
    rv >= 1,
    "Participation",
    rv.toFixed(2) +
      "× volume · " +
      fmtUsd(signal.volume, { compact: true }) +
      " vs " +
      fmtUsd(avg, { compact: true }) +
      " mean of the prior 20. Minimum 1×.",
  );
  add(
    !!barrier,
    "Exit level",
    barrier ? "Nearest unbroken " + opposing + " at " + price(barrier.level) + "." : "No confirmed opposing pivot for a target.",
  );
  const wait = (next: string): Analysis => ({ state: "wait", closeTime, checks, headline: "No valid setup", next, why: [] });
  if (!tested || !barrier || checks.some((x) => !x.pass)) {
    const missing = [
      (entry - ema) * sign <= 0 ? "the close was " + (short ? "at or above" : "at or below") + " EMA 20" : "",
      (rsi - 50) * sign <= 0 ? "RSI was " + rsi.toFixed(1) : "",
      rv < 1 ? "volume was " + rv.toFixed(2) + "× its 20-bar average" : "",
    ].filter(Boolean);
    const context = missing.length ? " " + missing.join(", ").replace(/^./, (x) => x.toUpperCase()) + "." : "";
    return wait(
      !futures && down
        ? "Wait for a bullish support retest with momentum and volume confirmation."
        : !tested
          ? "Wait for a candle to test " + defense + " and close back " + (short ? "below" : "above") + " it."
          : !barrier
            ? "Wait for a confirmed opposing level."
            : "The " + defense + " retest needs confirmation." + context + " Recheck after the next close.",
    );
  }
  const edge = short ? Math.max(wick, tested.level) : Math.min(wick, tested.level);
  const stop = edge - sign * atr * 0.5;
  const target = barrier.level - sign * atr * 0.1;
  const unit = { short, entry, stop, target, fee: 10, slip: 10, size: 1 };
  const model = projection(unit);
  const enough = !!model && Number.isFinite(model.ratio) && model.loss > 0 && model.ratio >= hurdle;
  add(
    enough,
    "After costs",
    (model ? model.ratio.toFixed(2) + "R" : "No room") + " at the nearest exit. Require 1.5R after fees and slippage.",
  );
  if (!enough || !model) return wait("The nearest exit leaves too little reward for the risk. Wait for a better price structure.");
  const forming = data.candles.at(-1)!;
  const validLive =
    [forming.close, forming.low, forming.high].every((v) => Number.isFinite(v) && v > 0) && forming.time * 1000 <= cutoff;
  if (forming !== signal) {
    if (!validLive || forming.time * 1000 !== closeTime || forming.close < forming.low || forming.close > forming.high)
      return blocked("The latest price observation is inconsistent.", "Wait for a verified update.");
    const boundary = forming.low <= Math.min(stop, target) || forming.high >= Math.max(stop, target);
    if (boundary || Math.abs(forming.close - entry) > 0.5 * atr) {
      const reason = boundary
        ? "Price already touched an exit boundary."
        : "Price moved more than 0.5 ATR from the confirmation close.";
      add(false, "Price moved", reason);
      return wait(reason + " Wait for another completed candle.");
    }
  }
  if (!Number.isFinite(capital) || capital <= 0 || !Number.isFinite(riskPct) || riskPct <= 0 || riskPct > 100)
    return wait("Enter positive hypothetical capital and a risk percentage up to 100%.");
  const budget = (capital * riskPct) / 100;
  const cap = capital / (1 + unit.fee / 10000);
  const size = Math.floor(Math.min(cap, budget / model.loss) * 100) / 100;
  if (!Number.isFinite(size) || size < 0.01) return wait("The calculated size is outside the supported range.");
  const plan = { ...unit, size };
  const amounts = projection(plan)!;
  return {
    state: "ready",
    closeTime,
    headline: short ? "Resistance rejection · Short" : "Support bounce · Long",
    next:
      "The retest held on " +
      rv.toFixed(2) +
      "× volume. The setup fails at " +
      price(stop) +
      " and expires at the next close. Gaps can increase loss.",
    checks,
    plan,
    why: [
      {
        label: "Entry",
        value: price(entry),
        reason:
          "Confirmation close after testing " +
          price(tested.level) +
          " from the " +
          stamp(tested.time * 1000) +
          " pivot. A fill at this price is not guaranteed.",
      },
      {
        label: "Stop",
        value: price(stop),
        reason:
          "Beyond the " +
          (short ? "higher high" : "lower low") +
          " of the retest and pivot (" +
          price(edge) +
          "), plus a 0.5 ATR buffer. ATR 14 is " +
          price(atr) +
          ".",
      },
      {
        label: "Target",
        value: price(target),
        reason:
          "0.1 ATR before " +
          opposing +
          " at " +
          price(barrier.level) +
          " from " +
          stamp(barrier.time * 1000) +
          ". This is the nearest intact opposing pivot.",
      },
      {
        label: "Size",
        value: fmtUsd(size),
        reason:
          fmtUsd(budget) +
          " risk budget ÷ " +
          (model.loss * 100).toFixed(3) +
          "% estimated stop loss" +
          (cap < budget / model.loss ? ", capped by capital including entry fee" : "") +
          ". Modeled risk " +
          fmtUsd(amounts.loss) +
          " · net upside " +
          fmtUsd(amounts.profit) +
          " (" +
          amounts.ratio.toFixed(2) +
          "R).",
      },
    ],
  };
}
