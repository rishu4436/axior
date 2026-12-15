import type { LevelsValue } from "@axior/intelligence";
import type { BgData } from "./data";

export interface MarketRead {
  move?: import("../../lib/move-evidence").Move | null;
  levels: LevelsValue | null;
  interval: "1D" | "4h" | "1h";
  source: string;
  peg?: { priceUsd: number; deviationBps: number } | null;
  stable?: boolean;
  sma?: number | null;
  rsi?: number | null;
  volume?: number | null;
  stale?: boolean;
  problem?: string;
  risks?: number;
}

export function fromBrief(d: BgData): MarketRead {
  function value<T>(kind: string) {
    const item = d.findings.find((f) => f.kind === kind);
    return item && ["AVAILABLE", "PARTIAL"].includes(item.availability) ? (item.value as T | null) : null;
  }
  const levels = value<LevelsValue>("technicals.levels");
  const daily = value<{ sma20: number; rsi14: number; to: string }>("technicals.daily");
  const vol = value<{ ratio: number; day: string }>("technicals.volume");
  const risks = value<{ counts: { RISK: number } }>("risk.token_security");
  const issue = d.findings.find((f) => f.kind === "technicals.levels")?.caveats[0];
  return {
    levels,
    interval: "1D",
    source: "CoinGecko · Global",
    problem:
      !levels && issue && /budget|rate.limit/i.test(issue)
        ? "CoinGecko request limit reached. Refresh in a minute for daily zones."
        : undefined,
    stable: d.profile === "stablecoin",
    peg: value("stablecoin.peg"),
    ...(daily && daily.to === levels?.to ? { sma: daily.sma20, rsi: daily.rsi14 } : {}),
    volume: vol && levels && Math.abs(Date.parse(vol.day) - Date.parse(levels.to)) <= 86400000 ? vol.ratio : null,
    risks: risks?.counts?.RISK,
    stale: d.findings.some(
      (f) => (f.kind === "technicals.levels" || f.kind === "stablecoin.peg") && f.availability === "STALE",
    ),
  };
}

export function interpret(read: MarketRead, now: number) {
  const { levels, interval, peg, stable, volume, sma } = read;
  const ms = { "1D": 86400000, "1h": 3600000, "4h": 14400000 }[interval];
  const time = Date.parse(levels?.to ?? "");
  const old = read.stale || (!!levels && (!Number.isFinite(time) || time > now || now - time > ms * 1.5));
  if (old || read.problem)
    return {
      title: old ? "Stale observation" : "Levels paused",
      why: read.problem || "The last observation is stale. Refresh before using these levels.",
    };
  if (stable)
    return {
      title: "Watch the peg",
      why:
        peg && Number.isFinite(peg.deviationBps)
          ? (peg.deviationBps === 0
              ? "The price is at the $1 peg."
              : "The price is " +
                Math.abs(peg.deviationBps).toFixed(1) +
                " bps " +
                (peg.deviationBps < 0 ? "below" : "above") +
                " the $1 peg.") + " Check redemption access and pool depth if the gap widens."
          : "Check the peg and exit liquidity. A current peg measurement is unavailable.",
    };
  if (!levels || !(levels.close > 0))
    return {
      title: "Levels unavailable",
      why: "No reliable closed-candle levels are available. Check the source history before evaluating a setup.",
    };
  const support = levels.supports[0],
    resistance = levels.resistances[0];
  const trend = sma && Number.isFinite(sma) ? (levels.close > sma ? "Above" : levels.close === sma ? "At" : "Below") : null;
  const position = resistance?.inZone
    ? "Testing resistance"
    : support?.inZone
      ? "Testing support"
      : support && resistance
        ? "Between zones"
        : resistance
          ? "Resistance overhead"
          : support
            ? "Support below"
            : "No confirmed range";
  const rationale = [
    trend && "The close is " + trend.toLowerCase() + " the 20-bar average.",
    volume != null && volume < 1 && "Volume is below its 30-day average, so look for stronger participation.",
    volume != null && volume >= 1 && "Volume met or exceeded its 30-day average. Check whether the next close holds.",
    !support && !resistance
      ? "No qualifying reactions on either side."
      : !support
        ? "No support zone emerged from this history."
        : !resistance
          ? "No resistance zone emerged from this history."
          : null,
    read.risks ? "Review the flagged token controls before evaluating price." : null,
  ]
    .filter(Boolean)
    .join(" ");
  return { title: position, why: rationale || "Watch the next close relative to the nearest zone.", levels, trend };
}
