/**
 * BabyGecko Core chat: deterministic answers from typed intents + AXIOR's computed evidence. No language model.
 * Only read-only GET endpoints are called. Every line carries its source and time; missing data is said, not guessed.
 */
import type { QueryClient } from "@tanstack/react-query";
import { valueAccount, type DemoAccount } from "@axior/paper-trading";
import {
  byCanonical, computeStress, planFeed, parseShocks, CHART_INTERVALS, type StressLoan, type StressPosition, describeFilter, describeTrend, execRow, execSummary, execWindowDays, journalEntries, journalReport, journalWindowDays, followUpTimeframes, LEVEL_TIMEFRAMES, LEVELS_TIMEFRAME, levelRequests, resolveIntent, suggestionsFor, CHART_INDICATORS,
  type AssetRef, type Indicator, type PageKind, type ParsedIntent, type ResolveResult, type ScanFilter, type WorkspaceAction,
} from "@axior/babygecko";
import type { BgStatement } from "@axior/intelligence/babygecko-narrate";
import { pxText } from "@axior/intelligence/babygecko-narrate";
import { dedupeNews } from "@axior/intelligence/news";
import { lpCompare, type LpPoolInput } from "@axior/financial-engine";
import { api } from "@/lib/api";
import type { MarketRow } from "@/lib/types";
import type { ChatButton, ChatEvidence, ChatMsg } from "@/store/babygecko";
import type { StoredReceipt } from "@/store/app";
import type { LastBacktest } from "@/store/strategy";
import { calendar } from "@/lib/market-context";
import { verifiedDates } from "@/lib/catalysts";
import { nearMove } from "@/lib/move-evidence";
import { ASSETS, catalystQuery, chartMove, contextQuery, currentChart, fibFor, levelsFor, PROVIDER, rwaQuery, rwaStatements, tabQuery, type BgData, type LevelsV } from "./data";

export interface ChatCtx {
  version: number; page: PageKind; marketId: string | null; chartTf: string;
  mode: "demo" | "live"; demo: DemoAccount | null; walletAddr: string | null; previousAsset?: AssetRef;
  /** Intent kinds BabyGecko answered last turn, so a bare "and on 4h?" repeats that request on the new timeframe. */
  previousKinds?: string[];
  /** Settled swap receipts recorded by AXIOR in this browser (FORK / MAINNET_SETTLED). Only the connected wallet's are used. */
  receipts?: StoredReceipt[];
  /** Personal feed inputs (local preferences): watchlist CoinGecko ids, explicit recent research (asset ids), muted publishers. */
  watchlist?: string[]; feedRecent?: string[]; feedMuted?: string[];
  /** Level watches already on ("assetId:timeframe"). */
  levelWatches?: string[];
  /** The Strategy Lab's latest backtest in this session (explanation is deterministic, computed by the Lab). */
  lastBacktest?: LastBacktest | null;
  /** Aborted when the user navigates away; pending data requests are cancelled and no answer is posted. */
  signal?: AbortSignal;
}
export interface ChatResult { msg: ChatMsg; autoApply: WorkspaceAction[]; aborted?: boolean; /** Verified assets the user explicitly researched this turn (for the personal feed). */ researched?: string[] }

const USABLE = new Set(["AVAILABLE", "PARTIAL", "STALE"]);
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const ev = (s: BgStatement["source"]): ChatEvidence => ({ provider: PROVIDER[s.provider] ?? s.provider, endpoint: s.endpoint, at: s.at, ...(s.url ? { url: s.url } : {}) });
const line = (s: BgStatement) => ({ text: s.text, source: ev(s.source) });
const regId = (a: AssetRef) => byCanonical(a.canonicalId)?.registryId ?? null;
const pctTxt = (x: number | null | undefined) => (x == null ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(2)}%`);
const usdS = (x: number) => `${x < 0 ? "-" : x > 0 ? "+" : ""}${usdC(Math.abs(x))}`;
const usdC = (x: number | null | undefined) => (x == null ? "—" : x >= 1e9 ? `$${(x / 1e9).toFixed(2)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(2)}M` : x >= 1e3 ? `$${(x / 1e3).toFixed(1)}K` : `$${x.toFixed(2)}`);

const NOT_BUILT: Partial<Record<ParsedIntent["kind"], string>> = {
  REPLAY: "Historical replay",
};

async function tab(qc: QueryClient, id: string, t: "brief" | "levels" | "news" | "onchain" | "events"): Promise<BgData> {
  return (await qc.fetchQuery(tabQuery(id, t))).data;
}

interface Part { lines: { text: string; source?: ChatEvidence }[]; notes: string[]; buttons: ChatButton[]; auto: WorkspaceAction[]; table?: ChatMsg["table"]; method?: string; caveats: string[]; private?: boolean }
const part = (): Part => ({ lines: [], notes: [], buttons: [], auto: [], caveats: [] });

function openBtn(a: AssetRef, v: number, label?: string): ChatButton { return { label: label ?? `Open ${a.symbol}`, action: { type: "OPEN_ASSET", asset: a, contextVersion: v }, testId: "bg-open-asset" }; }

async function handle(i: ParsedIntent, c: ChatCtx, qc: QueryClient, r: ResolveResult, text: string): Promise<Part> {
  const p = part();
  const a = i.assets[0];
  const id = a ? regId(a) : null;
  const here = !!id && c.page === "trade" && c.marketId === id;
  const notInUniverse = (x: AssetRef) => p.notes.push(`${x.symbol} (${x.name}) is not in AXIOR's verified Solana universe, so BabyGecko only has CoinGecko market data for it. It is not tradable here.`);

  switch (i.kind) {
    case "ANALYZE_ASSET": case "ANALYZE_TREND": case "EXPLAIN_MOVE": {
      if (!a) break;
      if (!id) { notInUniverse(a); await globalSnapshot(a, p, c); break; }
      const d = await tab(qc, id, "brief");
      const pick = i.kind === "ANALYZE_TREND" ? d.statements.filter((s) => s.section === "technicals" || s.kind === "technicals.levels").slice(0, 4)
        : i.kind === "EXPLAIN_MOVE" ? [...d.statements.filter((s) => s.section === "overview" || s.kind === "technicals.volume").slice(0, 3)]
          : d.sections.flatMap((sec) => d.statements.filter((s) => s.section === sec).slice(0, 2)).slice(0, 5);
      p.lines.push(...pick.map(line));
      if (i.kind === "EXPLAIN_MOVE") {
        const chart = here ? currentChart(id) : null;
        const move = chartMove(chart, Date.now());
        if (chart && move) {
          const volume = move.volumeRatio == null ? "volume unavailable" : move.volumeRatio.toFixed(2)+"× normal volume";
          p.lines.push({text: chart.timeframe+" · "+move.change.toFixed(2)+"% vs "+move.average.toFixed(2)+"% average absolute change · "+volume+" (20 previous bars)", source:{provider:"Chart",endpoint:chart.endpoint,at:new Date(move.end).toISOString()}});
          if (move.priceSpike || move.volumeSpike) {
            const coin = a.coinId ?? null;
            const q = catalystQuery(coin);
            const [context,feed] = await Promise.all([
              coin ? qc.fetchQuery(contextQuery(coin)).catch(()=>null) : null,
              q.enabled ? qc.fetchQuery(q).catch(()=>null) : null,
            ]);
            const nearby = nearMove(move,[...(context?.data.news??[]),...(feed?.data.updates??[])]);
            for (const item of nearby) p.lines.push({text:item.timing+" · "+item.title,source:{provider:item.source,endpoint:"Publication",at:new Date(item.time).toISOString(),url:item.url}});
            if (!nearby.length) p.notes.push("No matching timestamped reports in the available coverage.");
          } else p.notes.push("No unusual price or volume change in the recent closed candles.");
        } else p.notes.push("Open a fresh chart with 22 consecutive closed candles to match reports to a move.");
        p.caveats.push("Timing alone cannot establish the cause of a move.");
      }
      if (!pick.length) p.notes.push(`No computed ${i.kind === "ANALYZE_TREND" ? "technical" : ""} statements are available for ${a.symbol} right now; nothing is guessed.`);
      p.method = "AXIOR rule-based statements from computed findings (no language model).";
      if (!here) p.buttons.push(openBtn(a, c.version));
      else if (d.profile !== "stablecoin") p.buttons.push({ label: "Draw zones", action: { type: "DRAW_ZONES", marketId: id, timeframe: LEVELS_TIMEFRAME, evidenceId: `technicals.levels:${id}`, contextVersion: c.version }, testId: "bg-draw-zones" });
      break;
    }
    case "DRAW_LEVELS": {
      if (!a) break;
      if (!id) { notInUniverse(a); p.notes.push("Support/resistance zones are computed only for verified AXIOR assets."); break; }
      // No timeframe asked: the active chart's interval when the engine supports it, otherwise daily, stated (never silent).
      const chartOk = here && LEVEL_TIMEFRAMES.includes(c.chartTf);
      const reqs = levelRequests(i.clause).map((q) => {
        if (q.timeframe) return { ...q, timeframe: q.timeframe };
        if (here && !chartOk) p.notes.push(`The chart shows ${c.chartTf} candles, which the levels engine does not use, so these are daily zones.`);
        return { ...q, timeframe: chartOk ? c.chartTf : LEVELS_TIMEFRAME };
      });
      // A single-timeframe request switches the chart to that candle view, but only once its levels actually resolved.
      const switchTf = here && reqs.length === 1 && reqs[0]!.timeframe !== c.chartTf && CHART_INTERVALS[reqs[0]!.timeframe] ? reqs[0]!.timeframe : null;
      const methods: string[] = [];
      let drew = false;
      // "alert me / let me know when … resistance": turn on in-app level triggers for the resolved timeframe(s).
      const wantsAlert = /\b(alert|notify|ping|warn) me\b|\blet me know\b|\btell me when\b|\bwatch (these|the|this|for)\b/.test(i.clause.toLowerCase());
      let watchBtns = 0;
      for (const q of reqs.slice(0, 4)) {
        const tf = q.timeframe, label = tf === "1D" ? "daily" : tf;
        const sideTxt = q.sides.length === 2 ? "support and resistance" : q.sides[0]!;
        const dailyBtn: ChatButton = { label: "Draw daily zones instead", action: { type: "DRAW_ZONES", marketId: id, timeframe: LEVELS_TIMEFRAME, evidenceId: `technicals.levels:${id}`, contextVersion: c.version, ...(q.sides.length === 1 ? { sides: q.sides } : {}) }, testId: "bg-draw-zones" };
        if (!LEVEL_TIMEFRAMES.includes(tf)) {
          p.notes.push(`${tf} ${sideTxt} is not computed: the levels engine supports ${LEVEL_TIMEFRAMES.join(", ")}. Nothing was drawn for ${tf}, and no other timeframe is substituted.`);
          if (here) p.buttons.push(dailyBtn);
          continue;
        }
        const { finding: f, statements } = await levelsFor(qc, id, tf);
        if (!f || !USABLE.has(f.availability) || !f.value) {
          p.notes.push(`${tf === "1D" ? "Daily" : tf} levels for ${a.symbol} are unavailable (${f?.availability ?? "no data"}): ${f?.caveats[0] ?? "the levels engine returned nothing"} Nothing was drawn for ${tf}.`);
          if (here && tf !== "1D") p.buttons.push(dailyBtn);
          continue;
        }
        const v = f.value as LevelsV;
        const want = (t: string) => q.sides.length === 2 || (q.sides[0] === "support" ? /support/i.test(t) && !/resistance/i.test(t) : /resistance/i.test(t));
        p.lines.push(...statements.filter((st) => want(st.text)).slice(0, 3).map((st) => ({ ...line(st), text: `${tf === "1D" ? "Daily" : tf}: ${st.text}` })));
        methods.push(f.method);
        const watching = (c.levelWatches ?? []).includes(`${id}:${tf}`);
        if (wantsAlert && !watching) {
          p.auto.push({ type: "WATCH_LEVELS", marketId: id, timeframe: tf, on: true, contextVersion: c.version });
          p.notes.push(`Level alerts on for ${a.symbol} ${label} zones: "approaching" within your threshold (default 1%) and "confirmed breakout" after 2 closed ${label === "daily" ? "daily" : tf} candles beyond the edge + 0.15×ATR. In-app monitoring while AXIOR is open only (no push, no background). Manage, mute or remove them under Intelligence → Protection.`);
        } else if (watchBtns < 2) {
          watchBtns++;
          p.buttons.push(watching ? { label: `Stop ${label} level alerts`, action: { type: "WATCH_LEVELS", marketId: id, timeframe: tf, on: false, contextVersion: c.version }, testId: "bg-unwatch-levels" }
            : { label: `Alert me near these ${label} levels`, action: { type: "WATCH_LEVELS", marketId: id, timeframe: tf, on: true, contextVersion: c.version }, testId: "bg-watch-levels" });
        }
        const draw: WorkspaceAction = { type: "DRAW_ZONES", marketId: id, timeframe: tf, evidenceId: f.id, contextVersion: c.version, ...(q.sides.length === 1 ? { sides: q.sides } : {}) };
        if (here) {
          if (switchTf === tf) { p.auto.push({ type: "SET_TIMEFRAME", timeframe: tf, marketId: id, contextVersion: c.version }); p.notes.push(`Switched the chart to ${CHART_INTERVALS[tf]!.label.split(" (")[0]}.`); }
          p.auto.push(draw); drew = true;
          const ns = q.sides.includes("support") ? Math.min(3, v.supports.length) : 0, nr = q.sides.includes("resistance") ? Math.min(3, v.resistances.length) : 0;
          p.notes.push(`Drew ${[q.sides.includes("support") ? `${ns} support` : "", q.sides.includes("resistance") ? `${nr} resistance` : ""].filter(Boolean).join(" and ")} zone${ns + nr === 1 ? "" : "s"} (${label}) on the chart.`);
          if (tf !== "1D" && c.chartTf !== tf && !(reqs.length === 1 && CHART_INTERVALS[tf])) p.notes.push(`Zones are price bands computed on ${tf} candles; the chart is showing ${c.chartTf} candles${CHART_INTERVALS[tf] ? "" : ` (the chart has no ${tf} candle view)`}.`);
        } else p.buttons.push(openBtn(a, c.version, `Open ${a.symbol} to draw zones`));
      }
      if (methods.length) p.method = [...new Set(methods)].join(" ");
      if (drew) p.buttons.push({ label: "Hide zones", action: { type: "CLEAR_ASSISTANT_OVERLAYS", contextVersion: c.version }, testId: "bg-hide-zones" });
      break;
    }
    case "SHOW_INDICATOR": {
      const ind = i.indicator as Indicator | undefined;
      if (!ind) break;
      const onChart = CHART_INDICATORS.has(ind);
      if (!onChart) p.notes.push(`${ind} is not available as a chart overlay yet. The chart offers RSI 14, MACD 12,26,9, EMA 50, SMA 20 and Bollinger 20,2.`);
      const tfAsk = i.timeframes.find((t) => t !== c.chartTf);
      if (tfAsk && c.page === "trade" && id && c.marketId === id) {
        if (CHART_INTERVALS[tfAsk]) { p.auto.push({ type: "SET_TIMEFRAME", timeframe: tfAsk, marketId: id, contextVersion: c.version }); p.notes.push(`Switched the chart to ${CHART_INTERVALS[tfAsk]!.label.split(" (")[0]}; the indicator values quoted here are from daily candles.`); }
        else p.notes.push(`${tfAsk} candles are not available on this chart (${Object.keys(CHART_INTERVALS).join(", ")} are); indicators stay on ${c.chartTf}.`);
      }
      if (ind === "MACD" && id) { const d = await tab(qc, id, "brief"); p.lines.push(...d.statements.filter((s) => /^MACD/.test(s.text)).map((s) => ({ ...line(s), text: `Daily candles: ${s.text}` }))); }
      if (ind === "RSI" && id) { const d = await tab(qc, id, "brief"); p.lines.push(...d.statements.filter((s) => /^RSI/.test(s.text)).map((s) => ({ ...line(s), text: `Daily candles: ${s.text}` }))); }
      if (onChart) {
        const act: WorkspaceAction = { type: "TOGGLE_INDICATOR", indicator: ind, on: i.indicatorOn !== false, contextVersion: c.version };
        if (c.page === "trade") { p.auto.push(act); p.notes.push(`${i.indicatorOn === false ? "Removed" : "Turned on"} ${ind} on the chart.`); }
        else if (a) p.buttons.push(openBtn(a, c.version, `Open ${a.symbol} chart`));
      }
      break;
    }
    case "SET_TIMEFRAME": {
      const tf = i.timeframes[0]!;
      const m = CHART_INTERVALS[tf];
      if (!m) { p.notes.push(`The chart's CoinGecko candles come in ${Object.keys(CHART_INTERVALS).join(", ")} intervals; ${tf} is not available and BabyGecko will not substitute it.`); for (const k of Object.keys(CHART_INTERVALS)) if (c.page === "trade" && c.marketId) p.buttons.push({ label: `Use ${k}`, action: { type: "SET_TIMEFRAME", timeframe: k, marketId: c.marketId, contextVersion: c.version } }); break; }
      if (c.page === "trade" && c.marketId) { p.auto.push({ type: "SET_TIMEFRAME", timeframe: tf, marketId: c.marketId, contextVersion: c.version }); p.notes.push(`Switched the chart to ${m.label}.`); }
      else p.notes.push("Open a market in Trade to change the chart timeframe.");
      break;
    }
    case "DRAW_FIBONACCI": {
      if (!a) break;
      if (!id) { notInUniverse(a); p.notes.push("Fibonacci is drawn only on AXIOR terminal charts."); break; }
      const asked = i.timeframes.find((t) => t !== c.chartTf);
      if (asked && !CHART_INTERVALS[asked]) { p.notes.push(`${asked} candles are not available on the chart (CoinGecko gives ${Object.keys(CHART_INTERVALS).join(", ")} here). Nothing was drawn at a different timeframe.`); }
      const tf = asked && CHART_INTERVALS[asked] ? asked : c.chartTf;
      const r = await fibFor(qc, id, tf);
      if ("error" in r) { p.notes.push(`Fibonacci unavailable: ${r.error}. Nothing was drawn.`); break; }
      if (!r.fib.ok) { p.notes.push(`No valid swing on ${tf} candles (${r.fib.detail}), so no Fibonacci levels were drawn.`); break; }
      const f = r.fib; const fmt = (x: number) => pxText(x);
      const key = f.levels.filter((l) => [0.382, 0.5, 0.618].includes(l.ratio)).map((l) => `${(l.ratio * 100).toFixed(1)}% ${fmt(l.price)}`).join(", ");
      const d = (t: number) => new Date(t * 1000).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
      p.lines.push({ text: `${a.symbol} ${tf} ${f.direction === "UP" ? "up-swing" : "down-swing"}: confirmed swing ${f.direction === "UP" ? "low" : "high"} ${fmt(f.direction === "UP" ? f.low.price : f.high.price)} (${d(f.direction === "UP" ? f.low.time : f.high.time)} IST) → ${f.direction === "UP" ? "high" : "low"} ${fmt(f.direction === "UP" ? f.high.price : f.low.price)} (${d(f.direction === "UP" ? f.high.time : f.low.time)} IST). Retracements: ${key}.`, source: { provider: "CoinGecko", endpoint: r.endpoint, at: new Date(r.fetchedAt).toISOString() } });
      p.method = `Fibonacci: highest confirmed pivot high and lowest confirmed pivot low (3 bars each side, last candle excluded) over the last ${f.bars} closed ${tf} candles; levels 0–100% at 23.6/38.2/50/61.8/78.6.`;
      p.caveats.push("Fibonacci levels are reference prices, not predictions; price can move through them.");
      const draw: WorkspaceAction = { type: "DRAW_FIBONACCI", marketId: id, timeframe: tf, contextVersion: c.version };
      if (here) {
        if (tf !== c.chartTf) p.auto.push({ type: "SET_TIMEFRAME", timeframe: tf, marketId: id, contextVersion: c.version });
        p.auto.push(draw);
        p.buttons.push({ label: "Hide drawings", action: { type: "CLEAR_ASSISTANT_OVERLAYS", contextVersion: c.version }, testId: "bg-hide-zones" });
      } else p.buttons.push(openBtn(a, c.version, `Open ${a.symbol} to draw`));
      break;
    }
    case "CLEAR_OVERLAYS": p.auto.push({ type: "CLEAR_ASSISTANT_OVERLAYS", contextVersion: c.version }); p.notes.push("Cleared BabyGecko's drawings (zones and Fibonacci). Your orders, position lines and indicators were not touched."); break;
    case "COMPARE_ASSETS": {
      const list = i.assets.slice(0, 4);
      const ids = list.map((x) => x.coinId).filter(Boolean) as string[];
      if (ids.length < 2) { p.notes.push("Name two to four assets to compare."); break; }
      const m = await api<MarketRow[]>(`/api/v1/markets?ids=${ids.join(",")}`, { signal: c.signal });
      const rows = list.map((x) => { const row = m.data.find((y) => y.id === x.coinId); return [x.symbol, row ? pxText(row.price ?? NaN) : "—", pctTxt(row?.change24h), pctTxt(row?.change7d), usdC(row?.marketCap), usdC(row?.volume24h), regId(x) ? "Tradable" : "Research only"]; });
      p.table = { head: ["Asset", "Price", "24h", "7d", "Mkt cap", "24h vol", "AXIOR"], rows };
      p.lines.push({ text: "Market snapshot", source: { provider: "CoinGecko", endpoint: "/coins/markets", at: new Date(m.meta.fetchedAt).toISOString() } });
      const trends = await Promise.all(list.map(async (x) => { const rid = regId(x); if (!rid) return null; try { const d = await tab(qc, rid, "brief"); return d.statements.find((s) => s.kind === "technicals.daily" && s.text.startsWith("Trend")) ?? null; } catch { return null; } }));
      for (const t of trends) if (t) p.lines.push(line(t));
      p.method = "Side-by-side CoinGecko market data; trend lines from AXIOR's daily technicals. Not a ranking or a recommendation.";
      break;
    }
    case "SUMMARIZE_NEWS": {
      if (!a || !id) { if (a) notInUniverse(a); break; }
      const d = await tab(qc, id, "news");
      const news = d.findings.find((f) => f.kind === "context.news");
      const items = ((news?.value as { items?: { title: string; publisher: string; postedAt: string | null; url: string }[] } | null)?.items ?? []).slice(0, 5);
      const ins = ((d.findings.find((f) => f.kind === "context.insights")?.value as { items?: { title: string; postedAt: string | null }[] } | null)?.items ?? []).slice(0, 2);
      for (const it of ins) p.lines.push({ text: `CoinGecko Insight: ${it.title}`, source: { provider: "CoinGecko", endpoint: "insights", at: it.postedAt } });
      for (const it of items) p.lines.push({ text: it.title, source: { provider: it.publisher, endpoint: "via CoinGecko /news", at: it.postedAt, url: it.url } });
      if (!items.length && !ins.length) p.notes.push(`No recent news or insights for ${a.symbol} (${news?.availability ?? "no data"}).`);
      p.caveats.push("Headlines only: BabyGecko has not read the full articles and does not summarize beyond what the headline states.");
      if (here) p.buttons.push({ label: "Open News tab", action: { type: "OPEN_RESEARCH_SECTION", section: "news", contextVersion: c.version } });
      break;
    }
    case "SHOW_EVENTS": {
      if (!a) break;
      const coin = a.coinId ?? null;
      const query = catalystQuery(coin);
      const [d, response] = await Promise.all([
        id ? tab(qc, id, "events").catch(()=>null) : null,
        query.enabled ? qc.fetchQuery(query).catch(()=>null) : null,
      ]);
      const feed = response?.data;
      const f = d?.findings.find((x) => x.kind === "events.upcoming");
      let evs = ((f?.value as { events?: { title: string; at: string; source: { provider: string; endpoint: string; url?: string } }[] } | null)?.events ?? []);
      if (id && a.kind === "rwa") { const rq = await qc.fetchQuery(rwaQuery); evs = [...evs, ...rwaStatements(rq.data, id).events]; }
      for (const e of evs.slice(0, 5)) p.lines.push({ text: e.title, source: { provider: PROVIDER[e.source.provider] ?? e.source.provider, endpoint: e.source.endpoint, at: e.at, ...(e.source.url ? { url: e.source.url } : {}) } });
      const dates = calendar(coin,Date.now());
      const schedule = verifiedDates(coin,Date.now(),feed);
      for (const e of schedule) p.lines.push({text:e.date+" · "+e.title+". "+e.detail,source:{provider:e.source,endpoint:"Schedule",at:null,url:e.url}});
      for (const item of feed?.updates.slice(0,3)??[]) {
        const stamp = new Date(item.time).toISOString();
        p.lines.push({text:(item.dateOnly ? stamp.slice(0,10)+" · " : "")+item.title,source:{provider:item.source,endpoint:"Announcement",at:item.dateOnly ? null : stamp,url:item.url}});
      }
      if (query.enabled && (!feed || feed.unavailable.length)) p.notes.push("Some primary feeds are unavailable.");
      for (const e of dates.project) p.lines.push({text:e.day+" · "+e.title+". "+e.detail,source:{provider:e.source,endpoint:"Organizer calendar",at:null,url:e.url}});
      if (!evs.length && !dates.project.length && !schedule.length) p.notes.push("No asset dates in the reviewed calendar. Coverage is incomplete.");
      for (const e of dates.reports) p.lines.push({text:e.day+" · Market-wide · "+e.label,source:{provider:"BLS",endpoint:"US release calendar",at:null,url:e.url}});
      if (dates.macro.length) p.lines.push({text:"Market-wide · Tentative US rate decisions on "+dates.macro.join(" and "),source:{provider:"Federal Reserve",endpoint:"FOMC calendar",at:null,url:dates.fed}});
      break;
    }
    case "TOKEN_HEALTH": {
      if (!a || !id) { if (a) notInUniverse(a); break; }
      const d = await tab(qc, id, "onchain");
      const sts = d.statements.filter((s) => s.section === "security" || s.section === "liquidity" || s.section === "holders").slice(0, 6);
      p.lines.push(...sts.map(line));
      const missing = d.findings.filter((f) => ["risk.token_security", "liquidity.dex", "holders.concentration"].includes(f.kind) && !USABLE.has(f.availability));
      for (const f of missing) p.notes.push(`${f.title}: ${f.availability.replace(/_/g, " ").toLowerCase()} — ${f.caveats[0] ?? "not available"}`);
      p.caveats.push("Token health facts are observations from on-chain and CoinGecko data, not a safety rating or a guarantee.");
      if (here) p.buttons.push({ label: "Open Risk tab", action: { type: "OPEN_RESEARCH_SECTION", section: "risk", contextVersion: c.version } });
      break;
    }
    case "RWA_ANALYSIS": {
      if (!a || !id) { if (a) notInUniverse(a); break; }
      if (a.kind !== "rwa") { p.notes.push(`${a.symbol} is not a tokenized equity, so there is no issuer, underlying or premium to show.`); break; }
      const rq = await qc.fetchQuery(rwaQuery);
      const r2 = rwaStatements(rq.data, id);
      p.lines.push(...r2.statements.map(line));
      if (!r2.statements.length) p.notes.push(`RWA intelligence for ${a.symbol} is unavailable right now.`);
      break;
    }
    case "FUNDING_COMPARE": {
      if (a && id) { const d = await tab(qc, id, "brief"); p.lines.push(...d.statements.filter((s) => s.section === "derivatives").slice(0, 3).map(line)); }
      p.notes.push("The Funding workspace compares venues with normalized intervals, open interest and costs.");
      p.buttons.push({ label: "Open Funding", action: { type: "OPEN_RESEARCH_SECTION", section: "funding", contextVersion: c.version }, testId: "bg-open-funding" });
      break;
    }
    case "PORTFOLIO_BRIEF": {
      p.private = true;
      if (c.mode === "demo") {
        const acc = c.demo;
        if (!acc) { p.notes.push("No demo account yet."); break; }
        const prices = await api<Record<string, { usd: number | null; change24h: number | null; lastUpdatedAt: number | null }>>(`/api/v1/prices?ids=${ASSETS.map((x) => x.coingeckoId).filter(Boolean).join(",")}`, { signal: c.signal });
        const marks: Record<string, string | undefined> = {};
        for (const x of ASSETS) { const pr = x.coingeckoId ? prices.data[x.coingeckoId]?.usd : null; if (pr != null) marks[x.id] = String(pr); }
        const v = valueAccount(acc, marks);
        const holdings = Object.entries(acc.spot).filter(([, h]) => Number(h.quantity) > 0).map(([aid, h]) => { const x = ASSETS.find((y) => y.id === aid); const pr = x?.coingeckoId ? prices.data[x.coingeckoId] : undefined; const val = pr?.usd != null ? Number(h.quantity) * pr.usd : null; return { sym: x?.symbol ?? aid, val, ch: pr?.change24h ?? null }; }).sort((x, y) => (y.val ?? 0) - (x.val ?? 0));
        p.lines.push({ text: `Demo equity ${usdC(v.equity.toNumber())}, cash ${usdC(v.cash.toNumber())}${v.perpUnrealized.toNumber() !== 0 ? `, unrealized perps ${usdC(v.perpUnrealized.toNumber())}` : ""}.`, source: { provider: "AXIOR", endpoint: "demo ledger + CoinGecko /simple/price", at: new Date(prices.meta.fetchedAt).toISOString() } });
        if (holdings.length) p.table = { head: ["Holding", "Value", "24h"], rows: holdings.slice(0, 6).map((h) => [h.sym, usdC(h.val), pctTxt(h.ch)]) };
        else p.notes.push("The demo account holds only cash, so there is nothing to brief beyond the balance.");
        if (v.spotUnpriced.length) p.notes.push(`Unpriced: ${v.spotUnpriced.join(", ")} (no current mark).`);
      } else {
        p.notes.push(c.walletAddr ? "Live holdings, P&L and flows for your connected wallet are on Portfolio (read on demand from Solana RPC)." : "Connect a wallet to see live holdings; BabyGecko never asks for keys.");
      }
      p.buttons.push({ label: "Open Portfolio", action: { type: "OPEN_RESEARCH_SECTION", section: "portfolio", contextVersion: c.version } });
      break;
    }
    case "PORTFOLIO_STRESS": {
      p.private = true;
      const { shocks, invalid } = parseShocks(text);
      for (const x of invalid) p.notes.push(`Not applied: ${x}.`);
      if (!shocks.length) { p.notes.push("Tell me the shock, e.g. \"what if SOL drops 30% and BONK drops 50%\" or \"stablecoins depeg 2%\". Only the shocks you specify are applied; nothing is forecast."); break; }
      const ids = ASSETS.map((x) => x.coingeckoId).filter(Boolean).join(",");
      const prices = await api<Record<string, { usd: number | null; change24h: number | null; lastUpdatedAt: number | null }>>(`/api/v1/prices?ids=${ids}`, { signal: c.signal });
      const markOf = (assetId: string) => { const x = ASSETS.find((y) => y.id === assetId); return x?.coingeckoId ? prices.data[x.coingeckoId]?.usd ?? null : null; };
      const canon = (assetId: string) => { const x = ASSETS.find((y) => y.id === assetId); return x ? `solana:${x.mint}` : assetId; };
      const positions: StressPosition[] = []; const loans: StressLoan[] = []; let scope = "";
      if (c.mode === "demo") {
        const acc = c.demo; if (!acc) { p.notes.push("No demo account yet."); break; }
        scope = `Demo account (spot holdings + cash${(acc.loans ?? []).some((x) => x.status === "OPEN") ? " + simulated loans" : ""})`;
        positions.push({ canonicalId: "demo:cash", symbol: "Cash (virtual USDC)", units: Number(acc.cash) + Number(acc.reservedCash), mark: 1, stable: true });
        for (const [aid, h] of Object.entries(acc.spot)) { const x = ASSETS.find((y) => y.id === aid); positions.push({ canonicalId: canon(aid), symbol: x?.symbol ?? aid, units: Number(h.quantity), mark: markOf(aid) }); }
        for (const l of (acc.loans ?? []).filter((x) => x.status === "OPEN")) {
          const cu = Number(l.collateralQty); const mk = markOf(l.collateralAssetId);
          if (!positions.some((x) => x.canonicalId === canon(l.collateralAssetId))) positions.push({ canonicalId: canon(l.collateralAssetId), symbol: l.collateralSymbol, units: 0, mark: mk });
          positions.push({ canonicalId: `loan-col:${l.id}`, symbol: `${l.collateralSymbol} (loan collateral)`, units: cu, mark: mk });
          loans.push({ id: l.id, collateralCanonicalId: canon(l.collateralAssetId), collateralSymbol: l.collateralSymbol, collateralUnits: cu, debtUsd: Number(l.debtUsd) + Number(l.interestAccrued), liquidationLtv: Number(l.market.liquidationThreshold) });
        }
        // Collateral rows must take the same shock as their asset.
        for (const pos of positions) if (pos.canonicalId.startsWith("loan-col:")) { const l = loans.find((x) => `loan-col:${x.id}` === pos.canonicalId)!; pos.canonicalId = l.collateralCanonicalId; }
        if (acc.perps.length) p.caveats.push(`${acc.perps.length} demo perp position${acc.perps.length === 1 ? " is" : "s are"} not modeled in this scenario (margin and liquidation are not recomputed).`);
      } else {
        if (!c.walletAddr) { p.notes.push("Connect a wallet (or switch to Demo) to stress-test holdings. BabyGecko only reads public balances."); break; }
        const w = await api<{ holdings: { mint: string; symbol: string | null; uiAmountString: string; verified: boolean }[]; unverifiedCount: number }>(`/api/v1/wallet/${c.walletAddr}/balances`, { signal: c.signal });
        scope = "Connected wallet, verified token balances (Solana RPC); protocol positions not included";
        for (const h of w.data.holdings.filter((x) => x.verified)) { const x = ASSETS.find((y) => y.mint === h.mint); positions.push({ canonicalId: `solana:${h.mint}`, symbol: h.symbol ?? h.mint.slice(0, 6), units: Number(h.uiAmountString), mark: x ? markOf(x.id) : null }); }
        if (w.data.unverifiedCount) p.caveats.push(`${w.data.unverifiedCount} unverified token account${w.data.unverifiedCount === 1 ? " is" : "s are"} excluded (no reviewed price).`);
        p.caveats.push("Lending, LP and perp positions of the connected wallet are not included in this scenario.");
      }
      // Merge duplicate canonical rows (spot + loan collateral of the same asset are shown separately by symbol).
      const res = computeStress(positions, shocks, loans);
      const shockTxt = shocks.map((x) => `${x.symbol} ${x.pct > 0 ? "+" : ""}${x.pct}%`).join(", ");
      p.lines.push({ text: `Hypothetical scenario (${shockTxt}): marked value ${usdC(res.total)} → ${usdC(res.shockedTotal)} (${res.delta >= 0 ? "+" : "−"}${usdC(Math.abs(res.delta))}). ${scope}.`, source: { provider: "AXIOR", endpoint: "stress simulator · CoinGecko /simple/price marks", at: new Date(prices.meta.fetchedAt).toISOString() } });
      if (res.rows.length || res.unchanged.length) p.table = { head: ["Holding", "Now", "Shock", "Scenario"], rows: [...res.rows, ...res.unchanged].sort((a, b) => b.value - a.value).slice(0, 8).map((x) => [x.symbol, usdC(x.value), x.shockPct ? `${x.shockPct > 0 ? "+" : ""}${x.shockPct}%` : "unchanged", usdC(x.shockedValue)]) };
      for (const l of res.loans) p.lines.push({ text: `Loan on ${l.collateralSymbol}: health ${l.health?.toFixed(2) ?? "—"} → ${l.shockedHealth?.toFixed(2) ?? "—"} (collateral × liquidation LTV ÷ debt ${usdC(l.debtUsd)})${l.liquidatable ? ": below 1.00, this demo loan would be liquidatable at these prices" : ""}.`, source: { provider: "AXIOR", endpoint: "demo loan snapshot", at: new Date(prices.meta.fetchedAt).toISOString() } });
      if (res.unpriced.length) p.notes.push(`No current mark for ${res.unpriced.join(", ")}: left out of totals rather than valued at zero.`);
      if (res.unmatchedShocks.length) p.notes.push(`Not held, so no effect: ${res.unmatchedShocks.join(", ")}.`);
      p.caveats.push("Only the shocks you specified are applied: no correlations, no forecast, no orders. Nothing in your account was changed.");
      p.method = "Stress: shocked value = units × current mark × (1 + shock); loan health = collateral × liquidation LTV ÷ debt.";
      break;
    }
    case "WALLET_RESEARCH": {
      if (!i.address) { p.notes.push("Paste a public Solana address to research it."); break; }
      p.private = true;
      const w = await api<{ address: string; holdings: { mint: string; symbol: string | null; uiAmountString: string; verified: boolean }[]; unverifiedCount: number }>(`/api/v1/wallet/${i.address}/balances`, { signal: c.signal });
      const known = w.data.holdings.filter((h) => h.verified && Number(h.uiAmountString) > 0);
      p.lines.push({ text: `${i.address.slice(0, 4)}…${i.address.slice(-4)} holds ${known.length} verified asset${known.length === 1 ? "" : "s"} and ${w.data.unverifiedCount} unverified token account${w.data.unverifiedCount === 1 ? "" : "s"}.`, source: { provider: "Solana RPC", endpoint: "getBalance + getTokenAccountsByOwner", at: new Date(w.meta.fetchedAt).toISOString() } });
      if (known.length) p.table = { head: ["Asset", "Amount"], rows: known.slice(0, 8).map((h) => [h.symbol ?? h.mint.slice(0, 6), Number(h.uiAmountString).toLocaleString("en-US", { maximumFractionDigits: 4 })]) };
      // DEX trades, transfers and CoinGecko-computed P&L (paid key); each part says why when it is missing — never "0 P&L".
      const wi = await api<{ findings: { kind: string; availability: string; value: Record<string, unknown> | null; caveats: string[]; method: string; sources: { endpoint: string; fetchedAt: string; sourceTimestamp?: string | null }[]; table?: { columns: string[]; rows: unknown[][] } }[] }>(`/api/v1/intelligence/portfolio?address=${i.address}`, { signal: c.signal }).catch(() => null);
      const fx = (k: string) => wi?.data.findings.find((f) => f.kind === k);
      const src = (f: NonNullable<ReturnType<typeof fx>>) => ({ provider: "CoinGecko", endpoint: f.sources[0]?.endpoint ?? "", at: f.sources[0]?.sourceTimestamp ?? f.sources[0]?.fetchedAt ?? null });
      const perf = fx("portfolio.performance"), act = fx("portfolio.activity"), xf = fx("portfolio.transfers");
      const usable = (f?: { availability: string; value: unknown }) => !!f && USABLE.has(f.availability) && !!f.value;
      if (usable(perf)) { const v = perf!.value as { realizedUsd: number | null; unrealizedUsd: number | null; tokens: number }; p.lines.push({ text: `CoinGecko-computed P&L over ${v.tokens} traded token${v.tokens === 1 ? "" : "s"}: realized ${v.realizedUsd == null ? "not reported" : usdS(v.realizedUsd)}, unrealized ${v.unrealizedUsd == null ? "not reported" : usdS(v.unrealizedUsd)} (indexed DEX trades only; provider figure, not AXIOR's).`, source: src(perf!) }); }
      else p.notes.push(`P&L: ${perf?.caveats[0] ?? "unavailable"}`);
      if (usable(act)) { const v = act!.value as { trades: number; buys: number; sells: number; volumeUsd: number; anomalous: number }; const last = act!.table?.rows[0]; p.lines.push({ text: `Recent DEX trades (latest page): ${v.trades} trade${v.trades === 1 ? "" : "s"}, ${v.buys} buys / ${v.sells} sells, ${usdC(v.volumeUsd)} volume${v.anomalous ? ` (${v.anomalous} flagged anomalous, excluded)` : ""}.`, source: { ...src(act!), ...(last?.[6] ? { url: `https://solscan.io/tx/${String(last[6])}` } : {}) } }); }
      else p.notes.push(`DEX trades: ${act?.caveats[0] ?? "unavailable"}`);
      if (usable(xf)) { const v = xf!.value as { transfers: number; in: number; out: number }; const last = xf!.table?.rows[0]; p.lines.push({ text: `Token transfers (latest page, separate from trades): ${v.in} in, ${v.out} out.`, source: { ...src(xf!), ...(last?.[5] ? { url: `https://solscan.io/tx/${String(last[5])}` } : {}) } }); }
      else p.notes.push(`Transfers: ${xf?.caveats[0] ?? "unavailable"}`);
      p.caveats.push("Read on request only. No identity is inferred, nothing is monitored in the background, and no wallet is followed or copied. Provider-indexed history can be incomplete.");
      break;
    }
    case "STRATEGY_REPORT": {
      const lb = c.lastBacktest;
      const open: ChatButton = { label: lb ? "Open Strategy Lab" : "Open Strategy Lab to run one", action: { type: "OPEN_RESEARCH_SECTION", section: "strategies", contextVersion: c.version }, testId: "bg-open-strategies" };
      if (!lb) { p.notes.push("No backtest has been run in this session. Run one in the Strategy Lab, then ask again; BabyGecko explains the run on screen rather than inventing one."); p.buttons.push(open); break; }
      const src = { provider: "AXIOR", endpoint: `Strategy Lab backtest (${lb.period.from} → ${lb.period.to}, CoinGecko daily closes)`, at: new Date(lb.at).toISOString() };
      p.lines.push(...[...lb.explanation.rules, ...lb.explanation.results].map((t) => ({ text: t, source: src })));
      p.caveats.push(...lb.explanation.cautions);
      p.method = lb.explanation.method;
      p.notes.push(`Explaining "${lb.name}" as last run in the Strategy Lab. This is a description of a simulation, not a recommendation.`);
      p.buttons.push(open);
      break;
    }
    case "JOURNAL": {
      p.private = true;
      const days = journalWindowDays(text), now = Date.now();
      const es = journalEntries({ fills: c.demo?.fills ?? [], receipts: c.walletAddr ? (c.receipts ?? []) : [], wallet: c.walletAddr ?? null });
      const from = days ? now - days * 86400_000 : Math.min(now, ...es.map((e) => e.at));
      const win = days ? (days === 1 ? "last 24 hours" : `last ${days} days`) : "all recorded";
      const open: ChatButton = { label: "Open journal", action: { type: "OPEN_RESEARCH_SECTION", section: "journal", contextVersion: c.version }, testId: "bg-open-journal" };
      let any = false;
      for (const label of ["PAPER", "FORK", "MAINNET_SETTLED"] as const) {
        const r = journalReport(es, label, from, now);
        if (!r.count) continue;
        any = true;
        const src = { provider: label === "PAPER" ? "AXIOR demo ledger" : label === "FORK" ? "Local fork receipts" : "Solana mainnet receipts", endpoint: `${r.count} ${label} receipt${r.count === 1 ? "" : "s"}, ${win}`, at: new Date(now).toISOString() };
        const hold = r.avgHoldingMs == null ? "" : ` Average holding ${r.avgHoldingMs >= 86400_000 ? `${(r.avgHoldingMs / 86400_000).toFixed(1)} days` : `${(r.avgHoldingMs / 3600_000).toFixed(1)} hours`} over ${r.holdingCount} closed position${r.holdingCount === 1 ? "" : "s"}.`;
        if (label === "PAPER") {
          const ex = r.execution;
          p.lines.push({ text: `PAPER, ${win}: ${r.count} trade${r.count === 1 ? "" : "s"} (${r.perDay.toFixed(2)}/day), ${usdC(r.notional ?? 0)} notional, fees ${usdC(r.fees ?? 0)}. Realized (average cost): ${r.realized == null ? "none recorded" : `${usdS(r.realized)} over ${r.realizedCount} closing fill${r.realizedCount === 1 ? "" : "s"} (${r.wins} up, ${r.losses} down)`}.${hold}${ex?.worst ? ` Worst measured execution: ${ex.worst.side.toLowerCase()} ${ex.worst.symbol} at ${ex.worst.shortfallBps!.toFixed(1)} bps vs reference.` : ""}`, source: src });
        } else {
          p.lines.push({ text: `${label}, ${win}: ${r.count} swap${r.count === 1 ? "" : "s"}, network fees ${(r.feesSol ?? 0).toFixed(6)} SOL.${r.worstLive ? ` Largest shortfall vs quote: ${r.worstLive.symbol} ${r.worstLive.shortfallBps!.toFixed(1)} bps.` : ""} No profit or loss: live swaps carry no cost basis in AXIOR.`, source: src });
        }
        if (r.sampleNote) p.notes.push(r.sampleNote); else for (const x of r.patterns) p.lines.push({ text: `${label} observation: ${x}`, source: src });
      }
      if (!any) p.notes.push(`No trades in the ${win} window. The journal is built from your demo fills and, with a wallet connected, swap receipts AXIOR recorded; swaps made outside AXIOR are not included.`);
      p.method = "On demand from your own receipts. PAPER, FORK and MAINNET_SETTLED are reported separately, never added together. Realized results are the demo engine's average-cost figures; holding time runs from the fill that opened a position from flat (perps: open to close).";
      p.caveats.push("Observations only, with at least 10 trades; no coaching and no predictions. Not tax advice. Notes, tags and exports are in the journal on the Portfolio page.");
      p.buttons.push(open);
      break;
    }
    case "LP_ANALYSIS": {
      // Pair: first named non-stable verified asset, else the active market. Quote is USDC (AXIOR's quote asset).
      const named = i.assets.map((x) => ({ x, rid: regId(x) })).filter((y) => y.rid && !/^usd/i.test(y.x.symbol));
      const pick = named[0] ?? (c.marketId && !/^usd/i.test(c.marketId) ? { x: null, rid: c.marketId } : null);
      const nonReg = i.assets.find((x) => !regId(x));
      if (!pick?.rid) { if (nonReg) notInUniverse(nonReg); p.notes.push("Which pair? LP planning covers verified AXIOR assets against USDC, e.g. \"compare LP pools for SOL/USDC\"."); break; }
      const sym = ASSETS.find((x) => x.id === pick.rid)?.symbol ?? pick.rid.toUpperCase();
      type LpResp = { pools: (LpPoolInput & { programName: string | null; feeNote: string })[]; notes: string[]; fetchedAt: number };
      const res = await qc.fetchQuery({ queryKey: ["lp-pools", pick.rid], queryFn: () => api<LpResp>(`/api/v1/lp/pools?base=${pick.rid}&quote=usdc`, { signal: c.signal }), staleTime: 120_000 });
      const pools = res.data.pools;
      if (!pools.length) { p.notes.push(res.data.notes[0] ?? `No ${sym}/USDC pools found.`); break; }
      const mv = /(fall|falls|drop|drops|down|decline|declines|crash|crashes|dump|dumps|lose|loses)\s*(by\s*)?(\d+(?:\.\d+)?)\s*%/.exec(i.clause) ?? /(rise|rises|up|pump|pumps|gain|gains|rally|rallies)\s*(by\s*)?(\d+(?:\.\d+)?)\s*%/.exec(i.clause);
      const chg = mv ? (/^(rise|rises|up|pump|pumps|gain|gains|rally|rallies)$/.test(mv[1]!) ? 1 : -1) * Number(mv[3]) / 100 : 0;
      if (chg <= -0.99) { p.notes.push("A price change of −99% or more is outside the model."); break; }
      const A = { capital: 1000, days: 30, priceChange: chg, range: { lower: -0.1, upper: 0.1 } };
      const rows = lpCompare(pools, A).map((rw, k) => ({ rw, pool: pools[k]! })).sort((x, y) => (y.pool.liquidityUsd ?? 0) - (x.pool.liquidityUsd ?? 0)).slice(0, 6);
      const src = { provider: "CoinGecko", endpoint: "/onchain/networks/solana/tokens/{mint}/pools + Solana RPC pool accounts", at: new Date(res.data.fetchedAt).toISOString() };
      const pc = (x: number | null) => (x == null ? "—" : `${x > 0 ? "+" : ""}${(x * 100).toFixed(2)}%`);
      const usd2 = (x: number | null) => (x == null ? "—" : `${x < 0 ? "−" : ""}$${Math.abs(x).toFixed(2)}`);
      p.lines.push({ text: `${sym}/USDC: ${pools.length} pool(s) found${chg ? `; scenario: ${sym} ${chg > 0 ? "rises" : "falls"} ${Math.abs(chg * 100)}% over 30 days` : "; scenario: price unchanged over 30 days"}, $1,000 USDC, CLMM range ±10% around the entry price.`, source: src });
      for (const { rw, pool } of rows.slice(0, 4)) {
        const name = pool.programName ?? pool.dex ?? "pool";
        p.lines.push({ text: `${name}: liquidity ${usdC(pool.liquidityUsd)}, 24h volume ${usdC(pool.volume24hUsd)}, fee ${rw.feeRate == null ? "unknown" : `${(rw.feeRate * 100).toFixed(3)}%`}${rw.lpShare != null && !rw.feeAssumed ? ` (${Math.round(rw.lpShare * 100)}% to LPs, read on-chain)` : ""}. ${rw.modeled ? `IL ${pc(rw.il)}${rw.outOfRange ? `, ends out of range (${rw.outOfRange})` : ""}; illustrative fees ${usd2(rw.fees)}${rw.feesUpperBound ? " (upper bound: assumes in range all period)" : ""}; net vs HODL ${usd2(rw.net)}.` : `Not modeled (${rw.unknowns.join("; ")}).`}`, source: src });
      }
      p.table = { head: ["Pool", "Model", "Fee", "Liquidity", "24h vol", "Fees 30d", "IL", "Net vs HODL"], rows: rows.map(({ rw, pool }) => [pool.programName ?? pool.dex ?? "—", rw.model === "CONSTANT_PRODUCT" ? "CP" : rw.model, rw.feeRate == null ? "?" : `${(rw.feeRate * 100).toFixed(3)}%`, usdC(pool.liquidityUsd), usdC(pool.volume24hUsd), usd2(rw.fees), pc(rw.il), usd2(rw.net)]) };
      p.method = "Constant product: IL = 2√r/(1+r) − 1, LP = C√r, HODL = C(1+r)/2. CLMM: L from capital at entry; amounts x = L(1/√P − 1/√b), y = L(√P − √a) inside [a, b]. Fees = 24h volume × on-chain fee × LP share × C/(pool liquidity + C) × days.";
      p.caveats.push("Pool liquidity (TVL) is not active liquidity; fees are scenarios, not expected earnings.", "DLMM bins and pools whose fee is not read on-chain are not modeled.", "Research only: AXIOR does not open liquidity positions.");
      p.buttons.push({ label: "Open Liquidity Planner", action: { type: "OPEN_RESEARCH_SECTION", section: "lp", contextVersion: c.version }, testId: "bg-open-lp" });
      break;
    }
    case "PERSONAL_FEED": {
      p.private = true;
      const stableIds = new Set(ASSETS.filter((x) => /^(USDC|USDT|PYUSD|USDS|USDG)$/i.test(x.symbol)).map((x) => x.id));
      let holdings: string[] = [], holdSrc = "";
      if (c.mode === "demo") { holdings = Object.entries(c.demo?.spot ?? {}).filter(([, h]) => Number(h.quantity) > 0).map(([aid]) => aid); holdSrc = "demo account"; if (Number(c.demo?.cash ?? 0) > 0) holdings.push(...[...stableIds].slice(0, 1)); }
      else if (c.walletAddr) {
        const w = await api<{ holdings: { mint: string; verified: boolean; uiAmountString: string }[] }>(`/api/v1/wallet/${c.walletAddr}/balances`, { signal: c.signal });
        holdings = w.data.holdings.filter((h) => h.verified && Number(h.uiAmountString) > 0).map((h) => ASSETS.find((x) => x.mint === h.mint)?.id).filter((x): x is string => !!x); holdSrc = "connected wallet (verified tokens only)";
      }
      const watch = (c.watchlist ?? []).map((cg) => ASSETS.find((x) => x.coingeckoId === cg)?.id).filter((x): x is string => !!x);
      const plan = planFeed({ holdings, watchlist: watch, recent: c.feedRecent ?? [], stableIds });
      if (plan.stablesOnly) {
        p.notes.push(`Your ${holdSrc} holds only stablecoins (${plan.heldStables.map((id) => ASSETS.find((x) => x.id === id)?.symbol ?? id).join(", ")}), and your watchlist and recent research are empty, so there is no asset news to prioritize. BabyGecko does not suggest speculative assets. Ask "show recent news for SOL" (or any asset) for general news.`);
        for (const id of plan.heldStables.slice(0, 2)) { const d = await tab(qc, id, "brief"); p.lines.push(...d.statements.filter((s) => /peg|\$1|depeg|stable/i.test(s.text)).slice(0, 2).map(line)); }
        break;
      }
      if (!plan.targets.length) { p.notes.push(c.mode === "live" && !c.walletAddr ? "Connect a wallet or add assets to your watchlist to build a personal feed." : "Nothing to build a feed from yet: no holdings, watchlist or recent research."); break; }
      const muted = new Set((c.feedMuted ?? []).map((x) => x.toLowerCase()));
      const per = await Promise.all(plan.targets.map(async (t) => { const d = await tab(qc, t.assetId, "news").catch(() => null); const f = d?.findings.find((x) => x.kind === "context.news"); return { t, f, items: ((f?.value as { items?: { title: string; publisher: string; postedAt: string | null; url: string }[] } | null)?.items ?? []) }; }));
      const raw = per.flatMap(({ t, items }) => items.map((it) => ({ ...it, assetIds: [t.assetId] })));
      const kept = raw.filter((it) => !muted.has(it.publisher.toLowerCase()));
      const stories = dedupeNews(kept);
      const sym = (id: string) => ASSETS.find((x) => x.id === id)?.symbol ?? id;
      const R: Record<string, number> = { holding: 0, watchlist: 1, recent: 2 };
      const rank = (ids: string[]) => Math.min(...ids.map((id) => R[plan.targets.find((t) => t.assetId === id)?.reason ?? "recent"]!));
      const ordered = stories.filter((s) => s.lead.postedAt).sort((a, b) => rank(a.assetIds) - rank(b.assetIds) || Date.parse(b.lead.postedAt!) - Date.parse(a.lead.postedAt!));
      // Within a priority tier, interleave assets (newest story of each asset first) so one busy asset doesn't fill the feed.
      const recent7 = ordered.filter((s) => Date.now() - Date.parse(s.lead.postedAt!) <= 7 * 86400_000);
      const fresh: typeof recent7 = [];
      for (const tier of [0, 1, 2]) {
        const queues = plan.targets.map((t) => recent7.filter((s) => rank(s.assetIds) === tier && s.assetIds[0] === t.assetId));
        for (let k = 0; queues.some((q) => q[k]); k++) for (const q of queues) if (q[k]) fresh.push(q[k]!);
      }
      p.lines.push({ text: `Feed for ${plan.targets.map((t) => `${sym(t.assetId)} (${t.reason})`).join(", ")}${plan.omitted ? ` and ${plan.omitted} more not fetched` : ""}: ${raw.length} headlines → ${stories.length} stories${raw.length - kept.length ? ` after muting ${raw.length - kept.length} from muted sources` : ""}; ${fresh.length} from the last 7 days.`, source: { provider: "CoinGecko", endpoint: "/news (per asset)", at: new Date().toISOString() } });
      for (const s of fresh.slice(0, 8)) p.lines.push({ text: `[${s.assetIds.map(sym).join(", ")}] ${s.lead.title}${s.alsoReportedBy.length ? ` (also ${[...new Set(s.alsoReportedBy.map((x) => x.publisher))].join(", ")}; counted once)` : ""}`, source: { provider: s.lead.publisher, endpoint: "via CoinGecko /news", at: new Date(s.lead.postedAt!).toISOString(), ...(s.lead.url.startsWith("https://") ? { url: s.lead.url } : {}) } });
      if (!fresh.length) p.notes.push("No stories from the last 7 days for these assets; older headlines are not shown as fresh.");
      for (const { t, f } of per) if (!f || f.availability !== "AVAILABLE") p.notes.push(`${sym(t.assetId)}: news ${f?.availability ?? "unavailable"}${f?.caveats[0] ? ` (${f.caveats[0]})` : ""}.`);
      p.method = "Priority: holdings, then watchlist, then assets you explicitly researched in chat (stablecoins excluded). Headlines from CoinGecko /news per asset, merged and de-duplicated (canonical URL, normalized headline, or ≥ 80% headline-word overlap within 48h); syndicated copies count once. Muted sources are filtered locally.";
      p.caveats.push("Headlines are third-party content; BabyGecko does not verify them or infer causation from them. Nothing here is a recommendation.");
      const pubs = [...new Set(fresh.slice(0, 8).map((s) => s.lead.publisher))].slice(0, 2);
      for (const pub of pubs) p.buttons.push({ label: `Mute ${pub}`, action: { type: "MUTE_FEED_SOURCE", publisher: pub, on: true, contextVersion: c.version }, testId: "bg-feed-mute" });
      for (const pub of (c.feedMuted ?? []).slice(0, 2)) p.buttons.push({ label: `Unmute ${pub}`, action: { type: "MUTE_FEED_SOURCE", publisher: pub, on: false, contextVersion: c.version } });
      if ((c.feedRecent ?? []).length) p.buttons.push({ label: "Clear research history", action: { type: "CLEAR_FEED_HISTORY", contextVersion: c.version }, testId: "bg-feed-clear" });
      break;
    }
    case "EXECUTION_REPORT": {
      p.private = true;
      const days = execWindowDays(text), since = days ? Date.now() - days * 86400_000 : 0;
      const lastOnly = !days && /\b(last|latest|most recent)\b/i.test(i.clause);
      const win = days ? `last ${days === 1 ? "24 hours" : `${days} days`}` : lastOnly ? "most recent" : "all recorded";
      if (c.mode === "demo") {
        const fills = (c.demo?.fills ?? []).filter((f) => f.instrument === "SPOT" && (f.side === "BUY" || f.side === "SELL") && f.at >= since).sort((a, b) => b.at - a.at);
        const rows = (lastOnly ? fills.slice(0, 1) : fills).map((f) => execRow({ id: f.id, at: f.at, side: f.side as "BUY" | "SELL", symbol: f.symbol, quantity: Number(f.quantity), referencePrice: Number(f.referencePrice) > 0 ? Number(f.referencePrice) : null, fillPrice: Number(f.fillPrice), fee: f.fee != null && f.fee !== "" ? Number(f.fee) : null, label: "PAPER", priceSource: f.priceSource, priceObservedAt: f.priceObservedAt }));
        if (!rows.length) { p.notes.push(`No demo (PAPER) spot fills in the ${win} window. Nothing to review.`); break; }
        const sum = execSummary(rows);
        const bps = (x: number | null) => (x == null ? "—" : `${x >= 0 ? "" : "−"}${Math.abs(x).toFixed(1)} bps`);
        if (rows.length === 1) {
          const r = rows[0]!;
          p.lines.push({ text: `PAPER ${r.side.toLowerCase()} ${r.quantity} ${r.symbol} filled at ${pxText(r.fillPrice)} vs reference ${r.referencePrice ? pxText(r.referencePrice) : "not recorded"}: shortfall ${bps(r.shortfallBps)}${r.shortfallUsd != null ? ` (${usdS(r.shortfallUsd)})` : ""}, fee ${r.fee != null ? usdC(r.fee) : "not recorded"}, total measured cost ${r.totalCostUsd != null ? usdS(r.totalCostUsd) : "not measurable"}.`, source: { provider: "AXIOR demo ledger", endpoint: `fill ${r.id.slice(0, 8)} · reference ${r.priceSource ?? "?"}`, at: new Date(r.priceObservedAt ?? r.at).toISOString() } });
        } else {
          p.lines.push({ text: `PAPER spot fills, ${win}: ${sum.count} fill${sum.count === 1 ? "" : "s"} (${sum.measured} measured${sum.omitted ? `, ${sum.omitted} without a reference price omitted` : ""}), ${usdC(sum.notional)} notional, notional-weighted shortfall ${bps(sum.weightedBps)} (${usdS(sum.shortfallUsd)}), fees ${usdC(sum.feesUsd)}, total measured cost ${usdS(sum.totalCostUsd)}.${sum.worst ? ` Worst: ${sum.worst.side.toLowerCase()} ${sum.worst.symbol} at ${bps(sum.worst.shortfallBps)}.` : ""}`, source: { provider: "AXIOR demo ledger", endpoint: "demo fills", at: new Date(rows[0]!.at).toISOString() } });
          p.table = { head: ["Time (IST)", "Side", "Asset", "Qty", "Fill", "Reference", "Shortfall", "Fee", "Label"], rows: rows.slice(0, 10).map((r) => [new Date(r.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }), r.side, r.symbol, String(r.quantity), pxText(r.fillPrice), r.referencePrice ? pxText(r.referencePrice) : "—", bps(r.shortfallBps), r.fee != null ? usdC(r.fee) : "—", r.label]) };
        }
        p.method = "Shortfall vs the reference price recorded at fill time: buy = (fill − ref) ÷ ref, sell = (ref − fill) ÷ ref, in bps; negative = favorable. Aggregate weighted by fill notional; fills without a reference are omitted, not counted as zero.";
        p.caveats.push("PAPER receipts: demo fills use AXIOR's simulated slippage and fee assumptions, so this measures the simulation, not a venue. No venue ranking is made from demo data.");
      } else {
        const rs = (c.receipts ?? []).filter((r) => c.walletAddr && r.wallet === c.walletAddr && r.reconciledAt >= since).sort((a, b) => b.reconciledAt - a.reconciledAt);
        const pick = lastOnly ? rs.slice(0, 1) : rs.slice(0, 10);
        if (!c.walletAddr) { p.notes.push("Connect a wallet to review its settled swap receipts. Nothing is read without a connected wallet."); break; }
        if (!pick.length) { p.notes.push(`No settled swap receipts recorded by AXIOR for this wallet in the ${win} window. Swaps made outside AXIOR are not included.`); break; }
        for (const r of pick) {
          const ok = r.minimumRespected ? "minimum received respected" : "minimum received NOT respected";
          p.lines.push({ text: `${r.classification} swap ${r.inputSymbol} → ${r.outputSymbol}: actual output vs quote ${Number(r.shortfallBps) >= 0 ? "short by" : "better by"} ${Math.abs(Number(r.shortfallBps)).toFixed(1)} bps; ${ok}; network fee ${(Number(r.feeLamports) / 1e9).toFixed(6)} SOL.`, source: { provider: r.classification === "FORK" ? "Local fork" : "Solana mainnet", endpoint: `tx ${r.signature.slice(0, 8)}… slot ${r.slot}`, at: new Date(r.reconciledAt).toISOString(), ...(r.classification === "MAINNET_SETTLED" ? { url: `https://solscan.io/tx/${r.signature}` } : {}) } });
        }
        p.method = "Benchmark: the Jupiter quote the swap was approved on (quoted vs actual output from the confirmed transaction). Mid-price shortfall is not computed for live receipts.";
        p.caveats.push("Only swaps AXIOR recorded in this browser for the connected wallet. FORK receipts are local-fork simulations and are never mixed with MAINNET_SETTLED. One receipt is not evidence of a venue's quality.");
      }
      break;
    }
    case "SCAN_MARKETS": {
      const filters: ScanFilter[] = i.filters ?? [];
      const trends = i.trends ?? [];
      const holders = trends.find((t) => t.metric === "holders");
      if (holders) p.notes.push(`"${describeTrend(holders)}" was not evaluated: it needs at least two comparable holder-count observations per token, which this scan does not have. No token passes an unknown criterion, so no results are listed.`);
      if (holders) break;
      const volTrend = trends.find((t) => t.metric === "volume");
      const poolScan = filters.some((f) => f.metric === "liquidity" || f.metric === "fdv") || !!volTrend || /\b(pools?|megafilter)\b/i.test(i.clause);
      if (poolScan) { await poolScout(p, c, filters, volTrend?.dir ?? null); break; }
      const m = await api<MarketRow[]>("/api/v1/markets?view=solana", { signal: c.signal });
      const losers = /\b(losers|down|dump|worst)\b/i.test(i.clause);
      let rows = m.data.filter((row) => filters.every((f) => { const val = f.metric === "volume24h" ? row.volume24h : f.metric === "marketCap" ? row.marketCap : f.metric === "change24h" ? row.change24h : f.metric === "change7d" ? row.change7d : f.metric === "price" ? row.price : null; if (val == null) return false; return f.op === "gt" ? val > f.value : val < f.value; }));
      rows = rows.sort((x, y) => (losers ? (x.change24h ?? 0) - (y.change24h ?? 0) : (y.change24h ?? 0) - (x.change24h ?? 0))).slice(0, 8);
      p.lines.push({ text: `${rows.length} match${rows.length === 1 ? "" : "es"}${filters.length ? ` for ${filters.map(describeFilter).join(" · ")}` : ""}, sorted by 24h change${losers ? " (ascending)" : ""}.`, source: { provider: "CoinGecko", endpoint: "/coins/markets (solana-ecosystem, top 100 by market cap)", at: new Date(m.meta.fetchedAt).toISOString() } });
      if (rows.length) p.table = { head: ["Asset", "Price", "24h", "24h vol", "AXIOR"], rows: rows.map((row) => [row.symbol, pxText(row.price ?? NaN), pctTxt(row.change24h), usdC(row.volume24h), row.solana ? "Tradable" : "Research only"]) };
      p.caveats.push("Coverage: CoinGecko's top 100 Solana-ecosystem coins by market cap. A match is a filter result, not a recommendation.");
      for (const row of rows.filter((x) => x.solana).slice(0, 3)) { const e = ASSETS.find((y) => y.id === row.solana!.assetId); if (e) p.buttons.push(openBtn({ chain: "solana", kind: "spl", canonicalId: `solana:${e.mint}`, symbol: e.symbol, name: e.name, mint: e.mint, ...(e.coingeckoId ? { coinId: e.coingeckoId } : {}) }, c.version)); }
      break;
    }
    default: {
      const label = NOT_BUILT[i.kind];
      if (label) p.notes.push(`${label} ${label.endsWith("s") ? "are" : "is"} not available in BabyGecko Core yet. Nothing was computed for that part.`);
    }
  }
  void r;
  return p;
}

interface ScoutRowV { poolAddress: string; baseMint: string; name: string; dex: string; baseSymbol: string | null; quoteSymbol: string | null; liquidity: number | null; volume24h: number | null; volumeH1: number | null; prevHourlyAvg: number | null; change24h: number | null; registryId: string | null }
interface ScoutResp { available: boolean; rows: ScoutRowV[]; evaluated: number; unknownExcluded: Record<string, number>; duplicatesMerged: number; scope: string; volumeTrendDefinition: string; serverSide: string[] }
const SCOUT_KEY: Partial<Record<ScanFilter["metric"], string>> = { liquidity: "liq", volume24h: "vol", fdv: "fdv", marketCap: "mcap", change24h: "chg" };

/** Market Scout over CoinGecko Megafilter pools (paid key). Keyless: says nothing was scanned; never silently swaps in another universe. */
async function poolScout(p: Part, c: ChatCtx, filters: ScanFilter[], trend: "up" | "down" | null) {
  const qs = new URLSearchParams();
  const skipped = filters.filter((f) => !SCOUT_KEY[f.metric]);
  for (const f of filters) { const k = SCOUT_KEY[f.metric]; if (k) qs.set(`${k}_${f.op === "gt" ? "min" : "max"}`, String(f.value)); }
  if (trend) qs.set("trend", trend);
  const chips = [...filters.filter((f) => SCOUT_KEY[f.metric]).map(describeFilter), ...(trend ? [describeTrend({ metric: "volume", dir: trend, text: "" })] : [])];
  if (skipped.length) p.notes.push(`Not available on the pool scan and NOT applied: ${skipped.map(describeFilter).join(", ")}. Results below are not filtered by ${skipped.length === 1 ? "it" : "them"}.`);
  const r = await api<ScoutResp>(`/api/v1/markets/scout?${qs.toString()}`, { signal: c.signal });
  const d = r.data;
  if (!d.available) { p.notes.push(`${r.meta.notes?.[0] ?? "Megafilter is unavailable."} Interpreted filters: ${chips.join(" · ") || "none"}.`); return; }
  const unk = Object.entries(d.unknownExcluded).map(([k, v]) => `${v} with unknown ${k === "volumeTrend" ? "volume trend" : k}`);
  p.lines.push({ text: `${d.rows.length} token${d.rows.length === 1 ? "" : "s"} match ${chips.join(" · ") || "no filters"} — ${d.evaluated} pools evaluated${unk.length ? `, excluded ${unk.join(", ")}` : ""}${d.duplicatesMerged ? `, ${d.duplicatesMerged} extra pool${d.duplicatesMerged === 1 ? "" : "s"} of the same token merged` : ""}. Sorted by 24h volume.`, source: { provider: "CoinGecko", endpoint: "/onchain/pools/megafilter (Solana)", at: new Date(r.meta.fetchedAt).toISOString() } });
  if (d.rows.length) p.table = { head: ["Token", "Pool", "Liquidity", "24h vol", "1h vol / prior 5h avg", "24h", "AXIOR"], rows: d.rows.slice(0, 10).map((x) => [`${x.baseSymbol ?? "?"} · ${x.baseMint.slice(0, 4)}…${x.baseMint.slice(-4)}`, `${x.quoteSymbol ? `${x.baseSymbol ?? "?"}/${x.quoteSymbol}` : x.name} · ${x.dex}`, usdC(x.liquidity), usdC(x.volume24h), x.volumeH1 != null && x.prevHourlyAvg != null ? `${usdC(x.volumeH1)} / ${usdC(x.prevHourlyAvg)}` : "—", pctTxt(x.change24h), x.registryId ? "Tradable" : "Research only"]) };
  p.caveats.push(`Scope: ${d.scope}. Server-side filters: ${d.serverSide.join(", ") || "none"}; the rest evaluated on known values only.`);
  if (trend) p.caveats.push(d.volumeTrendDefinition);
  p.caveats.push("A match is a filter result, not a recommendation or a safety rating.");
  for (const x of d.rows.filter((y) => y.registryId).slice(0, 3)) { const e = ASSETS.find((y) => y.id === x.registryId); if (e) p.buttons.push(openBtn({ chain: "solana", kind: "spl", canonicalId: `solana:${e.mint}`, symbol: e.symbol, name: e.name, mint: e.mint, ...(e.coingeckoId ? { coinId: e.coingeckoId } : {}) }, c.version)); }
}

async function globalSnapshot(a: AssetRef, p: Part, c: ChatCtx) {
  if (!a.coinId) return;
  const m = await api<MarketRow[]>(`/api/v1/markets?ids=${a.coinId}`, { signal: c.signal });
  const row = m.data[0];
  if (!row) { p.notes.push(`CoinGecko returned no market data for ${a.symbol}.`); return; }
  p.lines.push({ text: `${row.name} trades at ${pxText(row.price ?? NaN)} (${pctTxt(row.change24h)} 24h, ${pctTxt(row.change7d)} 7d), market cap ${usdC(row.marketCap)}${row.rank ? ` (rank #${row.rank})` : ""}, 24h volume ${usdC(row.volume24h)}.`, source: { provider: "CoinGecko", endpoint: "/coins/markets", at: row.lastUpdated ?? new Date(m.meta.fetchedAt).toISOString() } });
}

/** Answer one user message. Never throws: data failures become honest notes. */
export async function answer(text: string, c: ChatCtx, qc: QueryClient): Promise<ChatResult> {
  const active = c.marketId ? ASSETS.find((x) => x.id === c.marketId) : undefined;
  const activeRef: AssetRef | undefined = active ? { chain: "solana", kind: active.categories.includes("TOKENIZED_SECURITY") ? "rwa" : "spl", canonicalId: `solana:${active.mint}`, symbol: active.symbol, name: active.name, mint: active.mint, ...(active.coingeckoId ? { coinId: active.coingeckoId } : {}) } : undefined;
  let r = resolveIntent(text, { activeAsset: activeRef, previousAsset: c.previousAsset, chartTimeframe: c.chartTf });
  // Bare timeframe follow-up ("and on 4h?"): repeat the previous chart request on that timeframe, and say so.
  const fu = !r.intents.length && !r.clarify ? followUpTimeframes(text) : null;
  const FOLLOW: Record<string, string> = { DRAW_LEVELS: "support and resistance", DRAW_FIBONACCI: "draw fibonacci" };
  const prevKind = c.previousKinds?.find((k) => FOLLOW[k]);
  let followNote: string | null = null;
  if (fu && prevKind) {
    const as = `${FOLLOW[prevKind]} on ${fu.join(" and ")}`;
    r = resolveIntent(as, { activeAsset: activeRef, previousAsset: c.previousAsset, chartTimeframe: c.chartTf });
    followNote = `Follow-up: read as "${as}".`;
  }
  const lpMove = /\b(falls?|drops?|declines?|crash(es)?|dumps?|rises?|pumps?|gains?|rall(y|ies)|goes (up|down))\s*(by\s*)?\d+(\.\d+)?\s*%/i.exec(text);
  const lpSym = r.intents[0]?.assets[0]?.symbol ?? c.previousAsset?.symbol ?? active?.symbol;
  if (c.previousKinds?.includes("LP_ANALYSIS") && r.intents.length === 1 && r.intents[0]!.kind === "PORTFOLIO_STRESS" && lpMove && lpSym) {
    const as = `liquidity pools for ${lpSym} if price ${lpMove[0].replace(/goes down/i, "falls").replace(/goes up/i, "rises")}`;
    r = resolveIntent(as, { activeAsset: activeRef, previousAsset: c.previousAsset, chartTimeframe: c.chartTf });
    followNote = "Follow-up: applied to the LP comparison above.";
  }
  const topicAsset = r.intents.find((i) => i.assets[0])?.assets[0] ?? activeRef;
  const msg: ChatMsg = { id: uid(), role: "assistant", text: "", at: Date.now(), topic: topicAsset?.symbol ?? "General", contextVersion: c.version, status: r.status, lines: [], notes: [...(followNote ? [followNote] : []), ...r.notes], buttons: [], caveats: [], kinds: r.intents.map((i) => i.kind) };
  const auto: WorkspaceAction[] = [];
  if (r.reasons.includes("INPUT_TOO_LONG")) { msg.text = "That message is longer than 32 KiB. Please shorten it."; return { msg, autoApply: [] }; }
  if (r.reasons.includes("EXECUTION_NOT_SUPPORTED") && activeRef) msg.buttons!.push(openBtn(activeRef, c.version, "Open the order form"));
  if (r.clarify) { msg.text = r.clarify.prompt; msg.chips = r.clarify.choices.map((ch) => (r.clarify!.kind === "asset" ? `${text.trim()} ${byCanonical(ch.value)?.symbol ?? ch.label}` : `${text.replace(/\bor\b/i, " ").trim()} on ${ch.value}`)).slice(0, 6); }
  const methods = new Set<string>();
  for (const i of r.intents.slice(0, 6)) {
    if (c.signal?.aborted) return { msg, autoApply: [], aborted: true };
    try {
      const p = await handle(i, c, qc, r, text);
      msg.lines!.push(...p.lines); msg.notes!.push(...p.notes); msg.buttons!.push(...p.buttons); msg.caveats!.push(...p.caveats); auto.push(...p.auto);
      if (p.table && !msg.table) msg.table = p.table;
      if (p.method) methods.add(p.method);
      if (p.private) msg.private = true;
    } catch (e) {
      if (c.signal?.aborted) return { msg, autoApply: [], aborted: true };
      const st = (e as { status?: number }).status;
      msg.notes!.push(st === 429 ? "Data provider rate limit reached; try again in a minute. Nothing is shown rather than guessing." : `Data unavailable for that request (${(e as Error).message}). Nothing is shown rather than guessing.`);
    }
  }
  msg.notes = [...new Set(msg.notes)];
  if (methods.size) msg.method = [...methods].join(" ");
  if (!r.intents.length && !r.clarify) {
    msg.text = r.reasons.includes("EXECUTION_NOT_SUPPORTED") ? "BabyGecko is read-only and can't place, change or sign trades." : r.reasons.includes("ASSET_UNKNOWN") ? "I couldn't match that asset." : "I didn't find a request I can answer. Try one of these:";
    msg.chips = suggestionsFor(c.page, activeRef?.symbol ?? null);
  } else if (!msg.text) msg.text = r.reasons.includes("EXECUTION_NOT_SUPPORTED") ? "BabyGecko is read-only and can't place trades. Here is the research instead." : r.status === "PARTIAL" ? "Here's what I could do; parts of the request are noted below." : "";
  // De-duplicate buttons by label.
  const seen = new Set<string>(); msg.buttons = msg.buttons!.filter((b) => (seen.has(b.label) ? false : (seen.add(b.label), true))).slice(0, 5);
  const chipAsset = topicAsset && regId(topicAsset) ? topicAsset.symbol : activeRef?.symbol ?? null;
  if (!msg.chips && r.intents.length) msg.chips = suggestionsFor(c.page, chipAsset).filter((s) => s.toLowerCase() !== text.trim().toLowerCase()).slice(0, 3);
  const researched = [...new Set(r.intents.filter((i) => ["ANALYZE_ASSET", "ANALYZE_TREND", "TOKEN_HEALTH", "COMPARE_ASSETS", "SUMMARIZE_NEWS"].includes(i.kind)).flatMap((i) => i.assets)
    .filter((a) => new RegExp(`\\b${a.symbol.replace(/[^a-z0-9]/gi, "")}\\b`, "i").test(text)).map((a) => regId(a)).filter((x): x is string => !!x))];
  return { msg, autoApply: auto, ...(researched.length ? { researched } : {}) };
}
