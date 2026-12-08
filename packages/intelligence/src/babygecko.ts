/**
 * BabyGecko Core: pure, deterministic helpers shared by the server composer and the client panel.
 * Nothing here fetches data or calls a model. Imports are type-only so client bundles stay small.
 */
import type { LevelsValue, LevelZone } from "./analytics/levels";
import { pxText } from "./babygecko-narrate";

export const BG_TABS = ["brief", "levels", "news", "onchain", "events"] as const;
export type BgTab = (typeof BG_TABS)[number];
export const BG_TAB_LABEL: Record<BgTab, string> = { brief: "Brief", levels: "Levels", news: "News", onchain: "On-chain", events: "Events" };

/** How BabyGecko frames an asset. Stablecoins, memecoins and tokenized equities each get their own hierarchy (owner brief §3). */
export type BgProfile = "stablecoin" | "memecoin" | "tokenized_equity" | "major" | "crypto";
export const BG_PROFILE_LABEL: Record<BgProfile, string> = { stablecoin: "Stablecoin", memecoin: "Memecoin", tokenized_equity: "Tokenized equity", major: "Major crypto", crypto: "Crypto" };

/** Fallback when CoinGecko categories are unavailable. Categories from /coins/{id} take precedence. */
const KNOWN_MEME = new Set(["bonk", "wif", "popcat", "mew", "fartcoin", "pengu", "trump", "moodeng", "pnut", "goat", "bome", "myro"]);
const KNOWN_MAJOR = new Set(["sol", "btc", "wbtc", "eth", "weth", "cbbtc"]);

export function bgProfile(a: { id: string; categories: readonly string[] }, cgCategories?: readonly (string | null)[] | null): BgProfile {
  if (a.categories.includes("STABLECOIN")) return "stablecoin";
  if (a.categories.includes("TOKENIZED_SECURITY")) return "tokenized_equity";
  if (cgCategories?.some((c) => !!c && /\bmeme\b/i.test(c))) return "memecoin";
  if (KNOWN_MEME.has(a.id)) return "memecoin";
  if (KNOWN_MAJOR.has(a.id)) return "major";
  return "crypto";
}

export type BgSection =
  | "overview" | "peg" | "rwa" | "technicals" | "levels" | "insights" | "news" | "events"
  | "smart_money" | "security" | "liquidity" | "derivatives" | "execution" | "portfolio" | "holders";

export const BG_SECTION_LABEL: Record<BgSection, string> = {
  overview: "Market overview", peg: "Peg", rwa: "RWA: issuer, underlying, hours, collateral", technicals: "Technical analysis", levels: "Key price levels",
  insights: "CoinGecko Insights", news: "News", events: "Upcoming events", smart_money: "Smart money", security: "Token security",
  liquidity: "Liquidity", derivatives: "Derivatives", execution: "Execution", portfolio: "Your exposure", holders: "Holders",
};

/**
 * Section order of the Brief per profile. A stablecoin is about the peg, liquidity and issuer controls (no momentum indicators);
 * a memecoin leads with security, liquidity and holder concentration; a tokenized equity leads with the underlying and market hours.
 */
export const BG_SECTION_ORDER: Record<BgProfile, BgSection[]> = {
  stablecoin: ["peg", "liquidity", "security", "holders", "execution", "news", "portfolio"],
  memecoin: ["security", "overview", "liquidity", "holders", "smart_money", "technicals", "levels", "insights", "derivatives", "execution", "portfolio"],
  tokenized_equity: ["rwa", "overview", "technicals", "levels", "execution", "security", "events", "insights", "portfolio"],
  major: ["overview", "technicals", "levels", "insights", "derivatives", "liquidity", "smart_money", "execution", "portfolio"],
  crypto: ["overview", "technicals", "levels", "insights", "liquidity", "security", "derivatives", "smart_money", "execution", "portfolio"],
};

/** Technical indicators are not meaningful for a pegged asset. */
export const bgHasLevels = (p: BgProfile) => p !== "stablecoin";

// ---------------------------------------------------------------- alerts

export type BgAlertKind = "resistance_approach" | "new_development" | "liquidity_warning" | "holder_concentration" | "upcoming_event" | "financing_opportunity";
export const BG_ALERT_LABEL: Record<BgAlertKind, string> = {
  resistance_approach: "Approaching resistance", new_development: "New market development", liquidity_warning: "Liquidity warning",
  holder_concentration: "Holder activity", upcoming_event: "Upcoming event", financing_opportunity: "Financing opportunity",
};
export interface BgAlert {
  /** Stable key: kind + subject + the triggering datum, so a dismissed alert stays dismissed while the condition is unchanged. */
  key: string;
  kind: BgAlertKind;
  subject: string;
  severity: "info" | "warning";
  title: string;
  detail: string;
  evidence: Record<string, string | number | boolean | null>;
  source: { provider: string; endpoint: string; at: string | null; url?: string };
}
/** Per-kind detector state so the UI can say which alerts are live and which are waiting on data (never a placeholder alert). */
export interface BgAlertStatus { kind: BgAlertKind; state: "LIVE" | "WAITING_ON_DATA" | "NOT_APPLICABLE"; reason: string }

export const ALERT_THRESHOLDS = {
  /** Resistance is "near" within max(this %, half the ATR as % of price). */
  resistanceNearPct: 1.5,
  /** News or a CoinGecko insight counts as new for this long after publication. */
  newDevelopmentHours: 24,
  /** Trade notional above this share of total DEX pool reserves is flagged. */
  liquidityWarnPct: 1,
  /** Top-10 holder share change (percentage points) between two AXIOR snapshots ≥ 20 h apart. */
  concentrationChangePts: 2,
  /** Verified events within this many days. */
  eventDays: 7,
  /** Financing alternative must beat the current one by at least this much over 30 days (after costs and buffer). */
  financingMinUsd: 1,
} as const;

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Nearest computed resistance zone that the close is approaching (below it, within the threshold) or trading inside. */
export function approachingResistance(v: LevelsValue | null | undefined, nearPct: number = ALERT_THRESHOLDS.resistanceNearPct): LevelZone | null {
  if (!v) return null;
  const z = v.resistances[0];
  if (!z) return null;
  const atrPct = v.atr14 != null && v.close > 0 ? (v.atr14 / v.close) * 100 : 0;
  const lim = Math.max(nearPct, atrPct * 0.5);
  return z.inZone || (z.distancePct >= 0 && z.distancePct <= lim) ? z : null;
}

export interface NewsLike { title: string; postedAt: string | null; url?: string | null; publisher?: string | null; kind: "news" | "insight" }
export interface BgEvent { id: string; title: string; at: string; verified: true; source: { provider: string; endpoint: string; url?: string } ; detail?: string }

export interface DetectInput {
  subject: string;
  symbol: string;
  now: number;
  levels?: { value: LevelsValue | null; fetchedAt: string | null; endpoint: string } | null;
  latest?: NewsLike[] | null;
  concentration?: { prevTop10Pct: number; prevAt: string; currTop10Pct: number; currAt: string; endpoint: string } | null;
  events?: BgEvent[] | null;
  /** Client-only inputs. */
  trade?: { notionalUsd: number; poolReserveUsd: number; poolEndpoint: string; poolFetchedAt: string | null } | null;
  financing?: { fromId: string; toId: string; benefitUsd: number; days: number; fetchedAt: string | null } | null;
}

/** Every alert is a real, detected condition over the supplied data. Missing inputs produce no alert. */
export function detectAlerts(i: DetectInput): BgAlert[] {
  const out: BgAlert[] = [];
  const z = approachingResistance(i.levels?.value);
  if (z && i.levels?.value) {
    out.push({
      key: `resistance_approach:${i.subject}:${z.low.toPrecision(6)}`, kind: "resistance_approach", subject: i.subject, severity: "info",
      title: `${i.symbol} is ${z.inZone ? "inside" : "approaching"} a resistance zone`,
      detail: z.inZone ? `Price ${pxText(i.levels.value.close)} is trading inside the ${pxText(z.low)}–${pxText(z.high)} zone (${z.touches} prior swing reactions).` : `Price ${pxText(i.levels.value.close)} is ${r2(z.distancePct)}% below the ${pxText(z.low)}–${pxText(z.high)} zone (${z.touches} prior swing reactions).`,
      evidence: { close: i.levels.value.close, zoneLow: z.low, zoneHigh: z.high, distancePct: r2(z.distancePct), touches: z.touches },
      source: { provider: "axior", endpoint: `levels over ${i.levels.endpoint}`, at: i.levels.fetchedAt },
    });
  }
  const fresh = (i.latest ?? []).filter((n) => { const t = Date.parse(n.postedAt ?? ""); return Number.isFinite(t) && t <= i.now + 5 * 60_000 && i.now - t <= ALERT_THRESHOLDS.newDevelopmentHours * 3600_000; })
    .sort((a, b) => Date.parse(b.postedAt!) - Date.parse(a.postedAt!));
  if (fresh[0]) {
    const n = fresh[0];
    out.push({
      key: `new_development:${i.subject}:${n.kind}:${n.postedAt}:${n.title.slice(0, 40)}`, kind: "new_development", subject: i.subject, severity: "info",
      title: n.kind === "insight" ? "New CoinGecko insight" : `New ${i.symbol} headline`,
      detail: `${n.title}${n.publisher ? ` (${n.publisher})` : ""}`,
      evidence: { postedAt: n.postedAt, items24h: fresh.length },
      source: { provider: "coingecko", endpoint: n.kind === "insight" ? "/insights" : "/news", at: n.postedAt, ...(n.url ? { url: n.url } : {}) },
    });
  }
  if (i.trade && i.trade.poolReserveUsd > 0 && i.trade.notionalUsd > 0) {
    const pct = (i.trade.notionalUsd / i.trade.poolReserveUsd) * 100;
    if (pct >= ALERT_THRESHOLDS.liquidityWarnPct) {
      out.push({
        key: `liquidity_warning:${i.subject}:${Math.round(i.trade.notionalUsd)}`, kind: "liquidity_warning", subject: i.subject, severity: "warning",
        title: "Trade is large relative to pool liquidity",
        detail: `Your ${Math.round(i.trade.notionalUsd).toLocaleString("en-US")} USD order is ${r2(pct)}% of the ${Math.round(i.trade.poolReserveUsd).toLocaleString("en-US")} USD in ${i.symbol}'s top DEX pool reserves. Expect price impact; check the quote before signing.`,
        evidence: { notionalUsd: r2(i.trade.notionalUsd), poolReserveUsd: Math.round(i.trade.poolReserveUsd), pctOfReserves: r2(pct) },
        source: { provider: "geckoterminal", endpoint: i.trade.poolEndpoint, at: i.trade.poolFetchedAt },
      });
    }
  }
  if (i.concentration) {
    const c = i.concentration, d = c.currTop10Pct - c.prevTop10Pct;
    const gapH = (Date.parse(c.currAt) - Date.parse(c.prevAt)) / 3600_000;
    if (gapH >= 20 && Math.abs(d) >= ALERT_THRESHOLDS.concentrationChangePts) {
      out.push({
        key: `holder_concentration:${i.subject}:${c.currAt.slice(0, 10)}`, kind: "holder_concentration", subject: i.subject, severity: "info",
        title: `Top-10 holder share ${d > 0 ? "rose" : "fell"} ${r2(Math.abs(d))} pts`,
        detail: `Top 10 holders held ${r2(c.prevTop10Pct)}% on ${c.prevAt.slice(0, 10)} and ${r2(c.currTop10Pct)}% on ${c.currAt.slice(0, 10)}. Top accounts include exchange and pool vaults.`,
        evidence: { prevTop10Pct: r2(c.prevTop10Pct), currTop10Pct: r2(c.currTop10Pct), changePts: r2(d), hoursBetween: Math.round(gapH) },
        source: { provider: "coingecko", endpoint: c.endpoint, at: c.currAt },
      });
    }
  }
  for (const e of i.events ?? []) {
    const t = Date.parse(e.at);
    if (e.verified && Number.isFinite(t) && t >= i.now && t - i.now <= ALERT_THRESHOLDS.eventDays * 86400_000) {
      out.push({
        key: `upcoming_event:${i.subject}:${e.id}`, kind: "upcoming_event", subject: i.subject, severity: "info", title: e.title,
        detail: `${e.detail ? `${e.detail} ` : ""}Scheduled ${e.at.replace("T", " ").slice(0, 16)} UTC.`, evidence: { at: e.at, inHours: Math.round((t - i.now) / 3600_000) },
        source: { provider: e.source.provider, endpoint: e.source.endpoint, at: null, ...(e.source.url ? { url: e.source.url } : {}) },
      });
    }
  }
  if (i.financing && i.financing.benefitUsd >= ALERT_THRESHOLDS.financingMinUsd) {
    const f = i.financing;
    out.push({
      key: `financing_opportunity:${i.subject}:${f.fromId}->${f.toId}`, kind: "financing_opportunity", subject: i.subject, severity: "info",
      title: "Lower estimated holding cost available",
      detail: `Holding this exposure via ${f.toId} instead of ${f.fromId} is estimated to cost ${r2(f.benefitUsd)} USD less over ${f.days} days after close/open costs and a buffer. Estimate only; AXIOR never migrates a position.`,
      evidence: { fromId: f.fromId, toId: f.toId, benefitUsd: r2(f.benefitUsd), days: f.days },
      source: { provider: "jupiter", endpoint: "/api/v1/cost/compare (refinancing)", at: f.fetchedAt },
    });
  }
  return out;
}
