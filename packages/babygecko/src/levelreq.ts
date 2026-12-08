import { normalize } from "./intent";
import { findTimeframes } from "./timeframe";

export type LevelSide = "support" | "resistance";
export interface LevelRequest { timeframe: string | null; sides: LevelSide[] }

const SIDE_RE: [RegExp, LevelSide[]][] = [
  [/\b(supports?|floors?|demand(?: zones?)?)\b/g, ["support"]],
  [/\b(resistances?|ceilings?|supply(?: zones?)?)\b/g, ["resistance"]],
  [/(\bs\/r\b|\bs&r\b|\bsr\b|\bkey levels?\b|\blevels?\b|\bzones?\b)/g, ["support", "resistance"]],
];
const BOTH: LevelSide[] = ["support", "resistance"];
const uniq = (xs: LevelSide[]): LevelSide[] => BOTH.filter((s) => xs.includes(s));

/**
 * Pair each support/resistance mention in one clause with its nearest timeframe phrase, e.g.
 * "draw 2 hour support, 3 hour resistance" → [{2h,[support]}, {3h,[resistance]}]. A timeframe with no side of its own gets every
 * side mentioned in the clause (or both). With no timeframe phrase there is one request with timeframe null (caller's default).
 */
export function levelRequests(clause: string): LevelRequest[] {
  const t = normalize(clause);
  const hits = findTimeframes(t).filter((h, i, a) => a.findIndex((x) => x.tf === h.tf) === i);
  const mentions: { start: number; end: number; sides: LevelSide[] }[] = [];
  for (const [re, sides] of SIDE_RE) for (const m of t.matchAll(re)) {
    const start = m.index!, end = start + m[0].length;
    if (!mentions.some((x) => start < x.end && end > x.start)) mentions.push({ start, end, sides });
  }
  const all = uniq(mentions.flatMap((m) => m.sides));
  const fallback = all.length ? all : BOTH;
  if (!hits.length) return [{ timeframe: null, sides: fallback }];
  const assigned = new Map<string, LevelSide[]>(hits.map((h) => [h.tf, []]));
  for (const m of mentions) {
    let best = hits[0]!, bestD = Infinity;
    for (const h of hits) {
      const d = h.end <= m.start ? m.start - h.end : m.end <= h.start ? h.start - m.end : 0;
      if (d < bestD) { best = h; bestD = d; }
    }
    assigned.get(best.tf)!.push(...m.sides);
  }
  return hits.map((h) => { const s = uniq(assigned.get(h.tf)!); return { timeframe: h.tf, sides: s.length ? s : fallback }; });
}

/**
 * A bare timeframe follow-up such as "and on 4h?", "what about 1h", "4h?" → ["4h"]. Anything with other content → null,
 * so a real request is never reinterpreted as a follow-up.
 */
export function followUpTimeframes(text: string): string[] | null {
  const t = normalize(text);
  const hits = findTimeframes(t);
  if (!hits.length) return null;
  let rest = t;
  for (const h of [...hits].reverse()) rest = rest.slice(0, h.start) + " " + rest.slice(h.end);
  rest = rest.replace(/\b(and|also|what|about|how|now|then|same|on|for|in|the|a|chart|timeframe|candles?|too|please|pls|plz)\b/g, " ").replace(/[\s?.!,]+/g, "");
  return rest ? null : [...new Set(hits.map((h) => h.tf))];
}
