/**
 * Deterministic conversational command engine (spec §5). No language model, no network, no transactions.
 * Pipeline: bound + normalize → strip quoted examples → split clauses → match intents with word-boundary aliases,
 * action cues, negation and hypothetical guards → bind assets (explicit, then context) and timeframes per clause →
 * decide SUPPORTED / PARTIAL / AMBIGUOUS / UNSUPPORTED with reason codes.
 */
import { defaultCatalog, toRef } from "./catalog";
import { parseFilters, parseTrends } from "./numbers";
import { findTimeframes } from "./timeframe";
import type { AssetRef, CatalogEntry, Clarification, Indicator, IntentKind, ParsedIntent, ReasonCode, ResolveResult } from "./types";

export const MAX_INPUT_BYTES = 32 * 1024;

/** Intents BabyGecko Core can actually answer in this release. Others resolve to NOT_IMPLEMENTED (shown honestly, never as working). */
export const IMPLEMENTED_INTENTS: ReadonlySet<IntentKind> = new Set<IntentKind>([
  "ANALYZE_ASSET", "DRAW_LEVELS", "SHOW_INDICATOR", "ANALYZE_TREND", "COMPARE_ASSETS", "SUMMARIZE_NEWS", "SHOW_EVENTS", "EXPLAIN_MOVE",
  "PORTFOLIO_BRIEF", "SCAN_MARKETS", "TOKEN_HEALTH", "FUNDING_COMPARE", "RWA_ANALYSIS", "CLEAR_OVERLAYS", "SET_TIMEFRAME", "WALLET_RESEARCH", "DRAW_FIBONACCI", "PORTFOLIO_STRESS", "EXECUTION_REPORT", "PERSONAL_FEED", "LP_ANALYSIS", "STRATEGY_REPORT", "JOURNAL",
]);
/** Intents that need an asset to answer. */
const NEEDS_ASSET: ReadonlySet<IntentKind> = new Set<IntentKind>(["ANALYZE_ASSET", "DRAW_LEVELS", "ANALYZE_TREND", "SUMMARIZE_NEWS", "SHOW_EVENTS", "EXPLAIN_MOVE", "TOKEN_HEALTH", "RWA_ANALYSIS", "DRAW_FIBONACCI"]);

/** Word-boundary patterns per intent. Order matters only for tie-breaking inside one clause. */
const PATTERNS: [IntentKind, RegExp][] = [
  ["CLEAR_OVERLAYS", /\b(clear|remove|hide|delete|erase|reset|undo)\b[\w\s]{0,30}?\b(zones?|overlays?|drawings?|levels?|lines?|annotations?|chart|s\/r|sr|s&r|support|resistance)\b|\bclear (it|all|everything)\b/],
  ["SET_TIMEFRAME", /\b(switch|change|set|go|move|flip|show)\b[\w\s]{0,20}?\b(timeframe|time frame|interval|candles?|chart)\b|\b(timeframe|interval)\b/],
  ["DRAW_FIBONACCI", /\b(fib|fibs|fibonacci|retracements?)\b/],
  ["DRAW_LEVELS", /\b(support|supports|resistance|resistances|s\/r|s&r|sr|key levels?|levels?|floor|ceiling|zones?|demand zone|supply zone|breakout|invalidation)\b/],
  ["SHOW_INDICATOR", /\b(rsi|macd|ema\s?\d*|sma\s?\d*|moving averages?|bollinger(?: bands?)?|bb|atr|vwap)\b/],
  ["COMPARE_ASSETS", /\b(compare|comparison|versus|vs\.?|better than|against)\b/],
  ["EXPLAIN_MOVE", /\bwhy\b[\w\s]{0,30}\b(up|down|pump|pumping|dump|dumping|moving|moved|rallying|falling|dropping|crashing|rising)\b|\b(what moved|explain (the )?(move|drop|pump|rally))\b/],
  ["PERSONAL_FEED", /\b(my (news )?feed|personal (news )?feed|news feed|news (for|on|about) my (holdings|portfolio|watchlist|bags?|coins|assets|tokens)|my (holdings|portfolio|watchlist|bags?)('?s)? news|my news)\b/],
  ["SUMMARIZE_NEWS", /\b(news|headlines?|articles?|insights?|what happened|latest updates?|khabar)\b/],
  ["SHOW_EVENTS", /\b(events?|catalysts?|calendar|unlocks?|earnings|dividends?|corporate actions?|upcoming)\b/],
  ["PORTFOLIO_STRESS", /\b(stress[- ]?test|scenario|what if [\w\s$&]*(drops?|falls?|crash(es)?|dumps?|tanks?|declines?|rises?|pumps?|gains?|depegs?|goes (up|down))|if [\w\s$&]{1,20} (drops?|falls?|crash(es)?|dumps?|tanks?|pumps?|rises?|depegs?) (by )?\d)/],
  ["PORTFOLIO_BRIEF", /\b(my (portfolio|holdings|positions|bags?|balance|account|pnl|p&l)|portfolio)\b/],
  ["WALLET_RESEARCH", /\b(wallet|address)\b/],
  ["SCAN_MARKETS", /\b(scan|scanner|screen|screener|movers|gainers|losers|top tokens|find tokens|find coins|radar|megafilter|filter|filters)\b|\b(find|show|list|search)\b[\w\s$]{0,20}?\b(tokens|coins|pools|memecoins)\b[\w\s]{0,10}?\b(with|where|that|above|over|under|below)\b/],
  ["TOKEN_HEALTH", /\b(safe|safety|rug|rugpull|honeypot|security|health|holders?|concentration|liquidity|risky|risk|mint authority|freeze authority)\b/],
  ["FUNDING_COMPARE", /\b(funding|funding rates?|basis|open interest|oi|perps? rates?)\b/],
  ["RWA_ANALYSIS", /\b(premium|discount|issuer|underlying|market hours|xstocks?|rwa|tokenized|tokenised|nav)\b/],
  ["LP_ANALYSIS", /\b(lps?|lp pools?|liquidity pools?|liquidity pool position|provid(e|ing) liquidity|liquidity provi\w*|impermanent loss|il|liquidity planner)\b/],
  ["EXECUTION_REPORT", /\b(execution report|execution quality|execution costs?|my fills|receipts?|slippage report|compare my (swaps|trades|fills))\b|\breview (my )?(last|latest|recent)? ?(swap|trade|fill|order)s?\b/],
  ["JOURNAL", /\b(journal|trading journal|trade journal|(daily|weekly|monthly) (trading |trade )?(report|review|recap)|my trades( today| this week| this month)?|trad(e|ing) history)\b/],
  ["STRATEGY_REPORT", /\b(strategy|strategies|backtest|back-test)\b/],
  ["REPLAY", /\b(replay|bar replay)\b/],
  ["ANALYZE_TREND", /\b(trend|trending|momentum|technicals?|technical analysis|ta|direction|bullish|bearish)\b/],
  ["ANALYZE_ASSET", /\b(analy[sz]e|analysis|analy[sz]is|research|overview|brief|summary|summari[sz]e|tell me about|what about|outlook|deep dive|explain|update on|look at|check|kya hai|batao)\b/],
];

/** Typo targets: only keywords ≥ 5 letters, edit distance 1, never for assets with collisions. */
const TYPO_WORDS = ["support", "resistance", "analyze", "analysis", "compare", "fibonacci", "bollinger", "portfolio", "momentum", "technical", "headlines", "liquidity", "security", "funding", "premium", "scanner", "levels", "events", "trend"];

const EXECUTION_RE = /\b(buy|sell|go long|go short|longing|shorting|ape into|open (a )?(position|trade|long|short)|close (my )?(position|trade)|place (an? )?order|market order|limit order|set (a )?(stop|stop[- ]loss|take[- ]profit|tp|sl)|leverage|lever up|borrow|repay|withdraw|deposit|swap|bridge|send|transfer|stake|unstake|kharido|becho)\b/;
const ACTION_CUE = /\b(show|draw|plot|mark|display|add|put|give|tell|what|whats|what's|where|which|how|analy[sz]e|check|find|compare|explain|summari[sz]e|scan|screen|list|open|turn on|enable|toggle|remove|clear|hide|switch|set|can you|could you|please|pls|dikhao|batao|lagao|kya)\b/;
const NEGATION = /\b(don't|dont|do not|never|not|no need to|without|stop showing|nahi|mat)\b/;
const HYPOTHETICAL = /\b(what if|suppose|imagine|hypothetically|if i were|let's say|lets say)\b/;
const EXAMPLE = /^\s*(for example|e\.g\.|eg|for instance|such as|like when)\b/;

const ADDRESS_RE = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g;

function bytes(s: string): number { return new TextEncoder().encode(s).length; }
function lev1(a: string, b: string): boolean {
  if (a === b) return false; if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++d > 1) return false; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } }
  return d + (a.length - i) + (b.length - j) <= 1;
}

/** Lower-case, NFKC, unify quotes/dashes, keep addresses out (they are extracted from the original text). */
export function normalize(input: string): string {
  return input.normalize("NFKC").replace(/[\u2018\u2019\u02BC]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, " ").toLowerCase();
}
/** Remove quoted material ("…", '…' at word boundaries, `…`) so quoted examples never trigger actions. */
export function stripQuotes(t: string): { text: string; quoted: string[] } {
  const quoted: string[] = [];
  const text = t.replace(/"[^"]{1,400}"|`[^`]{1,400}`|(^|\s)'[^'\n]{1,200}'(?=\s|$|[.,!?;:])/g, (m) => { quoted.push(m.trim()); return " "; });
  return { text, quoted };
}
export function splitClauses(t: string): string[] {
  return t.split(/[.;!?\n]+\s*|\s*,?\s+\b(?:and then|then|also|plus|after that|aur phir|phir)\b\s+|,\s+and\s+(?=(?:show|draw|plot|mark|give|tell|what|where|compare|check|analy|summari|scan|clear|remove|hide|switch|set))/).map((c) => c.trim()).filter(Boolean);
}
function typoFix(clause: string): { text: string; fixed: boolean } {
  let fixed = false;
  const text = clause.replace(/[a-z]{5,}/g, (w) => { if (TYPO_WORDS.includes(w)) return w; const hit = TYPO_WORDS.find((k) => k.length >= 5 && lev1(w, k)); if (hit) { fixed = true; return hit; } return w; });
  return { text, fixed };
}

export interface ResolveOptions {
  catalog?: CatalogEntry[];
  /** Active market from the workspace (route), if any. */
  activeAsset?: AssetRef;
  /** Asset from the previous unambiguous chat turn. */
  previousAsset?: AssetRef;
  /** Current chart interval (e.g. "30m", "4h"). */
  chartTimeframe?: string;
}

interface AssetHit { entry: CatalogEntry; start: number; end: number; exact: boolean }
function findAssets(clause: string, originalClause: string, cat: CatalogEntry[]): { hits: AssetHit[]; ambiguous: CatalogEntry[][]; unknownTicker: string[] } {
  const hits: AssetHit[] = []; const ambiguous: CatalogEntry[][] = []; const unknownTicker: string[] = [];
  // 1) Mint addresses (case-sensitive) from the original clause.
  for (const m of originalClause.matchAll(ADDRESS_RE)) { const e = cat.find((c) => c.mint === m[0]); if (e) hits.push({ entry: e, start: -1, end: -1, exact: true }); }
  // 2) Aliases, longest first, at word boundaries. "sol" never matches inside "solid" or "unsolved".
  const aliases = cat.flatMap((e) => e.aliases.map((a) => ({ a, e }))).sort((x, y) => y.a.length - x.a.length);
  const taken: [number, number][] = [];
  for (const { a, e } of aliases) {
    if (a.length < 2) continue;
    const re = new RegExp(`(^|[^a-z0-9&$])\\$?(${a.replace(/[.*+?^${}()|[\]\\&]/g, (c) => `\\${c}`)})(?![a-z0-9])`, "g");
    for (const m of clause.matchAll(re)) {
      const start = m.index! + m[1]!.length; const end = start + m[0].length - m[1]!.length;
      if (taken.some(([s, t]) => start < t && end > s)) continue;
      const same = aliases.filter((x) => x.a === a).map((x) => x.e);
      const uniq = [...new Map(same.map((x) => [x.canonicalId, x])).values()];
      if (uniq.length > 1) { ambiguous.push(uniq); taken.push([start, end]); continue; }
      taken.push([start, end]);
      if (!hits.some((h) => h.entry.canonicalId === e.canonicalId)) hits.push({ entry: e, start, end, exact: true });
    }
  }
  // 3) $TICKER or bare all-caps tickers in the original text that we do not know.
  for (const m of originalClause.matchAll(/\$([A-Za-z][A-Za-z0-9]{1,9})\b/g)) { const s = m[1]!.toLowerCase(); if (!cat.some((e) => e.aliases.includes(s))) unknownTicker.push(m[1]!.toUpperCase()); }
  return { hits: hits.sort((a, b) => a.start - b.start), ambiguous, unknownTicker };
}

/** Every indicator named in the clause, in order, once each ("RSI and MACD" → [RSI, MACD]). */
function indicatorsOf(clause: string): Indicator[] {
  const pats: [Indicator, RegExp][] = [["RSI", /\brsi\b/], ["MACD", /\bmacd\b/], ["BOLLINGER", /\b(bollinger|bb)\b/], ["ATR", /\batr\b/], ["VWAP", /\bvwap\b/], ["EMA", /\bema\s?\d*\b/], ["SMA", /\b(sma\s?\d*|moving averages?)\b/]];
  return pats.map(([k, re]) => { const m = re.exec(clause); return m ? { k, at: m.index } : null; }).filter((x): x is { k: Indicator; at: number } => !!x).sort((a, b) => a.at - b.at).map((x) => x.k);
}

/** Resolve free text (1 word to 1,000+ words, ≤ 32 KiB) into typed, read-only intents. */
export function resolveIntent(input: string, opts: ResolveOptions = {}): ResolveResult {
  const cat = opts.catalog ?? defaultCatalog();
  const inputBytes = bytes(input);
  const base = { intents: [] as ParsedIntent[], notes: [] as string[], skipped: [] as { clause: string; reason: ReasonCode }[], inputBytes };
  if (inputBytes > MAX_INPUT_BYTES) return { ...base, status: "UNSUPPORTED", reasons: ["INPUT_TOO_LONG"], notes: [`Message is ${Math.ceil(inputBytes / 1024)} KiB; BabyGecko reads up to 32 KiB per message.`] };
  if (!input.trim()) return { ...base, status: "UNSUPPORTED", reasons: ["EMPTY_INPUT"] };

  const reasons = new Set<ReasonCode>();
  const { text: unquoted, quoted } = stripQuotes(normalize(input));
  if (quoted.length) base.notes.push(`Ignored ${quoted.length} quoted passage${quoted.length === 1 ? "" : "s"} (treated as examples, not commands).`);
  const originalNoQuotes = stripQuotes(input.normalize("NFKC")).text;
  const clauses = splitClauses(unquoted);
  const origClauses = splitClauses(originalNoQuotes);
  let clarify: Clarification | undefined;
  let lastAsset: AssetRef | undefined = opts.previousAsset;
  let executionAsked = false;

  clauses.forEach((rawClause, ci) => {
    const orig = origClauses[ci] ?? rawClause;
    if (EXAMPLE.test(rawClause)) { base.skipped.push({ clause: rawClause, reason: "EXAMPLE_SKIPPED" }); return; }
    const { text: clause, fixed } = typoFix(rawClause);
    const tokens = clause.split(/\s+/).filter(Boolean);
    const short = tokens.length <= 8 || /\?\s*$/.test(rawClause);
    // "review my last swap" names a past trade; only execution verbs outside that phrase count as an order request.
    const reviewRe = PATTERNS.find(([k]) => k === "EXECUTION_REPORT")![1];
    const execText = clause.replace(new RegExp(reviewRe.source, "g"), (m) => " ".repeat(m.length));
    const exec = EXECUTION_RE.exec(execText);
    if (exec && !NEGATION.test(clause.slice(0, exec.index))) {
      // Allow "should I buy SOL?" research reading only as analysis, never as execution.
      executionAsked = true;
    }
    const { hits, ambiguous, unknownTicker } = findAssets(clause, orig, cat);
    const addresses = [...orig.matchAll(ADDRESS_RE)].map((m) => m[0]).filter((a) => !cat.some((c) => c.mint === a));
    const tfHits = findTimeframes(clause);
    const found: { kind: IntentKind; at: number; match: number }[] = [];
    for (const [kind, re] of PATTERNS) {
      const m = re.exec(clause);
      if (!m) continue;
      const at = m.index;
      const before = clause.slice(Math.max(0, at - 40), at);
      const lastNeg = before.match(new RegExp(NEGATION.source, "g"));
      if (lastNeg && kind !== "CLEAR_OVERLAYS") { base.skipped.push({ clause: rawClause, reason: "NEGATED_SKIPPED" }); continue; }
      if (HYPOTHETICAL.test(clause) && kind !== "PORTFOLIO_STRESS" && kind !== "LP_ANALYSIS") { base.skipped.push({ clause: rawClause, reason: "HYPOTHETICAL_SKIPPED" }); continue; }
      // Long clauses need an action cue near the keyword so incidental mentions don't trigger actions.
      if (!short) {
        const pre = clause.slice(0, at).split(/\s+/).filter(Boolean).slice(-5).join(" ");
        const post = clause.slice(at + m[0].length).split(/\s+/).filter(Boolean).slice(0, 3).join(" ");
        if (/[,]/.test(pre.slice(-25)) && !ACTION_CUE.test(pre.split(",").pop() ?? "")) continue;
        if (!ACTION_CUE.test(`${pre} ${m[0]} ${post}`)) continue;
      }
      found.push({ kind, at, match: fixed ? 1 : 3 });
    }
    // Suppressions: clearing zones is not drawing them; "timeframe" alone with levels is a levels request.
    const kinds = new Set(found.map((f) => f.kind));
    if (kinds.has("CLEAR_OVERLAYS")) { kinds.delete("DRAW_LEVELS"); kinds.delete("SHOW_INDICATOR"); if (/\b(rsi|macd|ema|sma|bollinger|bb|atr|vwap)\b/.test(clause)) { kinds.delete("CLEAR_OVERLAYS"); kinds.add("SHOW_INDICATOR"); } }
    if (kinds.has("SET_TIMEFRAME") && (kinds.has("DRAW_LEVELS") || kinds.has("SHOW_INDICATOR") || kinds.has("ANALYZE_TREND")) && !/\b(switch|change|set|flip|go)\b/.test(clause)) kinds.delete("SET_TIMEFRAME");
    if (kinds.has("SET_TIMEFRAME") && !tfHits.length) kinds.delete("SET_TIMEFRAME");
    if (kinds.has("COMPARE_ASSETS") && hits.length < 2) { if (hits.length === 1 && opts.activeAsset && opts.activeAsset.canonicalId !== hits[0]!.entry.canonicalId) { /* compare with active */ } else kinds.delete("COMPARE_ASSETS"); }
    if (kinds.has("COMPARE_ASSETS")) { kinds.delete("ANALYZE_ASSET"); kinds.delete("ANALYZE_TREND"); }
    if (kinds.has("EXPLAIN_MOVE")) { kinds.delete("ANALYZE_ASSET"); kinds.delete("SUMMARIZE_NEWS"); }
    if (kinds.has("PERSONAL_FEED")) { kinds.delete("SUMMARIZE_NEWS"); kinds.delete("PORTFOLIO_BRIEF"); kinds.delete("ANALYZE_ASSET"); }
    if (kinds.has("WALLET_RESEARCH") && !addresses.length && !/\b(my wallet)\b/.test(clause)) kinds.delete("WALLET_RESEARCH");
    if (/\bmy wallet\b/.test(clause) && kinds.has("WALLET_RESEARCH")) { kinds.delete("WALLET_RESEARCH"); kinds.add("PORTFOLIO_BRIEF"); }
    if (addresses.length && !kinds.size) kinds.add("WALLET_RESEARCH");
    if (kinds.has("LP_ANALYSIS")) for (const k of ["PORTFOLIO_STRESS", "TOKEN_HEALTH", "COMPARE_ASSETS", "SCAN_MARKETS", "ANALYZE_ASSET", "PORTFOLIO_BRIEF"] as const) kinds.delete(k);
    if (kinds.has("JOURNAL") && kinds.has("EXECUTION_REPORT")) kinds.delete(/\bjournal\b/.test(clause) ? "EXECUTION_REPORT" : "JOURNAL");
    if (kinds.has("JOURNAL")) for (const k of ["PORTFOLIO_BRIEF", "ANALYZE_ASSET", "ANALYZE_TREND", "PORTFOLIO_STRESS"] as const) kinds.delete(k);
    if (kinds.has("PORTFOLIO_STRESS")) kinds.delete("PORTFOLIO_BRIEF");
    if (kinds.has("SCAN_MARKETS") && kinds.has("TOKEN_HEALTH") && /\bliquidity\b/.test(clause) && /\b(above|over|below|under|>|<)\b/.test(clause)) kinds.delete("TOKEN_HEALTH");
    if (kinds.has("RWA_ANALYSIS") && kinds.has("ANALYZE_ASSET")) kinds.delete("ANALYZE_ASSET");
    if (kinds.size > 1) kinds.delete("ANALYZE_ASSET");
    // A bare asset mention ("SOL", "analyze Bitcoin", "BTC ka analysis") is an analysis request.
    if (!kinds.size && hits.length && short && !executionAsked) kinds.add(hits.length > 1 && /\b(and|or|vs|,)\b/.test(clause) ? "COMPARE_ASSETS" : "ANALYZE_ASSET");
    if (executionAsked && !kinds.size && hits.length) kinds.add("ANALYZE_ASSET");
    if (!kinds.size) return;

    // Asset binding: explicit → active market → previous chat context.
    let assets: AssetRef[] = hits.map((h) => toRef(h.entry));
    if (ambiguous.length && !assets.length) {
      const opts2 = ambiguous[0]!;
      clarify = { kind: "asset", prompt: "That symbol matches more than one asset. Which one?", choices: opts2.map((e) => ({ label: `${e.symbol} · ${e.name}`, value: e.canonicalId })) };
      reasons.add("ASSET_AMBIGUOUS");
    }
    if (unknownTicker.length && !assets.length) { reasons.add("ASSET_UNKNOWN"); base.notes.push(`${unknownTicker.join(", ")} is not in AXIOR's verified universe; search it in the pair picker.`); }
    if (kinds.has("COMPARE_ASSETS") && assets.length === 1 && opts.activeAsset) assets = [opts.activeAsset, ...assets];
    if (!assets.length && !reasons.has("ASSET_AMBIGUOUS") && !(unknownTicker.length)) {
      const ctxAsset = opts.activeAsset ?? lastAsset;
      if (ctxAsset) assets = [ctxAsset];
    }
    if (assets.length) lastAsset = assets[assets.length - 1];

    // Timeframes: conflicting "1h or 4h" needs clarification.
    const tfs = [...new Set(tfHits.map((h) => h.tf))];
    if (tfs.length > 1 && /\bor\b/.test(clause.slice(tfHits[0]!.start, tfHits[tfHits.length - 1]!.end))) {
      clarify = { kind: "timeframe", prompt: "Which timeframe should I use?", choices: tfs.map((t) => ({ label: t, value: t })) };
      reasons.add("TIMEFRAME_AMBIGUOUS"); return;
    }
    const inds = indicatorsOf(clause);
    const indOn = !/\b(remove|hide|turn off|disable|clear|off)\b/.test(clause);
    for (const kind of kinds) {
      if (NEEDS_ASSET.has(kind) && !assets.length) {
        if (!clarify) { reasons.add("ASSET_REQUIRED"); clarify = { kind: "asset", prompt: "Which asset do you mean?", choices: cat.filter((e) => e.tradable).slice(0, 6).map((e) => ({ label: e.symbol, value: e.canonicalId })) }; }
        continue;
      }
      const variants = kind === "SHOW_INDICATOR" && inds.length > 1 ? inds : [inds[0]];
      for (const ind of variants) {
      const pi: ParsedIntent = { kind, clause: orig.trim().slice(0, 200), assets: kind === "SCAN_MARKETS" || kind === "PORTFOLIO_BRIEF" || kind === "FUNDING_COMPARE" ? assets.slice(0, 1) : assets.slice(0, kind === "COMPARE_ASSETS" ? 4 : 1), timeframes: tfs, match: found.find((f) => f.kind === kind)?.match ?? 2 };
      if (kind === "SHOW_INDICATOR" && ind) { pi.indicator = ind; pi.indicatorOn = indOn; }
      if (kind === "WALLET_RESEARCH" && addresses[0]) pi.address = addresses[0];
      if (kind === "SCAN_MARKETS") { const f = parseFilters(clause); pi.filters = f.filters; const tr = parseTrends(clause); if (tr.length) pi.trends = tr; if (f.invalid.length) { reasons.add("FILTER_INVALID"); base.notes.push(`Could not use: ${f.invalid.join("; ")}`); } }
      if (!IMPLEMENTED_INTENTS.has(kind)) reasons.add("NOT_IMPLEMENTED");
      base.intents.push(pi);
      }
    }
  });

  if (executionAsked) { reasons.add("EXECUTION_NOT_SUPPORTED"); base.notes.push("BabyGecko is read-only: it cannot buy, sell, swap, borrow or set orders. Use the order form; it keeps its own checks and confirmation."); }
  // De-duplicate identical intents across clauses.
  const seen = new Set<string>();
  base.intents = base.intents.filter((i) => { const k = `${i.kind}|${i.assets.map((a) => a.canonicalId).join(",")}|${i.timeframes.join(",")}|${i.indicator ?? ""}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const usable = base.intents.filter((i) => IMPLEMENTED_INTENTS.has(i.kind));
  let status: ResolveResult["status"];
  if (clarify && !usable.length) status = "AMBIGUOUS";
  else if (!base.intents.length) { status = "UNSUPPORTED"; if (!reasons.size) reasons.add("NO_SUPPORTED_INTENT"); }
  else if (!usable.length) status = "UNSUPPORTED";
  else if (reasons.size || usable.length < base.intents.length || clarify) status = "PARTIAL";
  else status = "SUPPORTED";
  return { ...base, status, reasons: [...reasons], ...(clarify ? { clarify } : {}) };
}
