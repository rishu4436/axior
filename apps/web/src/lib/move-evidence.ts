export type Bar = { time: number; open: number; high: number; low: number; close: number; volume?: number | null };
export type Move = {
  start: number;
  end: number;
  change: number;
  average: number;
  volumeRatio: number | null;
  priceSpike: boolean;
  volumeSpike: boolean;
};

// Times are bucket starts in seconds. Compare the most recent unusual closed bar with
// its own prior 20 close-to-close changes and volume, never a rolling 24h volume.
export function unusualMove(bars: Bar[], seconds: number, cutoff: number): Move | null {
  if (!Number.isSafeInteger(seconds) || seconds <= 0 || !Number.isFinite(cutoff)) return null;
  const lookback = Math.max(1, Math.min(96, Math.floor(86400 / seconds)));
  const closed = bars.filter((b) => (b.time + seconds) * 1000 <= cutoff).slice(-lookback - 21);
  const last = closed.at(-1);
  if (!last || cutoff >= (last.time + 2 * seconds) * 1000) return null;
  let latest: Move | null = null;
  for (let i = closed.length - 1; i >= 21; i--) {
    const window = closed.slice(i - 21, i + 1);
    const b = closed[i]!;
    if (
      window.some(
        (v, j) =>
          !Number.isSafeInteger(v.time) ||
          v.time !== b.time - (21 - j) * seconds ||
          ![v.low, v.high, v.close, v.open].every((x) => Number.isFinite(x) && x > 0) ||
          v.high < Math.max(v.open, v.close) ||
          v.low > Math.min(v.open, v.close),
      )
    )
      break;
    const baseline = window.slice(1, 21);
    const average = baseline.reduce((sum, v, j) => sum + Math.abs(v.close / window[j]!.close - 1) * 100, 0) / 20;
    const change = (b.close / window[20]!.close - 1) * 100;
    const avgVolume = baseline.every((v) => Number.isFinite(v.volume) && v.volume! > 0)
      ? baseline.reduce((sum, v) => sum + v.volume!, 0) / 20
      : 0;
    const volumeRatio = avgVolume > 0 && Number.isFinite(b.volume) && b.volume! >= 0 ? b.volume! / avgVolume : null;
    const priceSpike = Math.abs(change) >= Math.max(0.5, 2 * average);
    const volumeSpike = volumeRatio != null && volumeRatio >= 2;
    const move = {
      start: b.time * 1000,
      end: (b.time + seconds) * 1000,
      change,
      average,
      volumeRatio,
      priceSpike,
      volumeSpike,
    };
    latest ??= move;
    if (priceSpike || volumeSpike) return move;
  }
  return latest;
}
export type Development = { time: number; title: string; source: string; url: string; dateOnly?: boolean };
export function nearMove(move: Move, stories: Development[]) {
  const window = Math.min(24 * 3600000, 2 * (move.end - move.start));
  if (!move.priceSpike && !move.volumeSpike) return [];
  return stories
    .filter((s) => !s.dateOnly && s.time >= move.start - window && s.time < move.end && /^https:\/\//.test(s.url))
    .sort((a, b) => Math.abs(a.time - move.start) - Math.abs(b.time - move.start))
    .filter((x, i, a) => a.findIndex((y) => y.url === x.url) === i)
    .slice(0, 3)
    .map((s) => ({ ...s, timing: s.time < move.start ? "Before the candle" : "During the candle" }));
}
