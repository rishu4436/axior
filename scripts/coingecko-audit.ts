/**
 * CoinGecko capability audit (read-only, budgeted, credential-redacting).
 *
 *   pnpm tsx scripts/coingecko-audit.ts            # run (needs COINGECKO_API_KEY in apps/web/.env.local or env)
 *
 * Rules enforced here:
 *  - One representative GET per endpoint / asset class; no retries; hard call cap (MAX_CALLS).
 *  - On 401/403/10005 the rest of that endpoint family is skipped (no retry loops).
 *  - The key is read from env / apps/web/.env.local, sent only in the x-cg-pro-api-key header
 *    (WebSocket: documented query param), and every byte written to disk is scrubbed and
 *    asserted key-free before writing.
 *  - Output: docs/evidence/coingecko/audit-run.json (redacted per-call evidence).
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = resolve(ROOT, "docs/evidence/coingecko/audit-run.json");
const BASE = "https://pro-api.coingecko.com/api/v3";
const MAX_CALLS = 120;
const TIMEOUT_MS = 20_000;
const UA = "Axior-capability-audit/1.0 (+https://axior-app.vercel.app)";

function loadKey(): string {
  if (process.env.COINGECKO_API_KEY?.trim()) return process.env.COINGECKO_API_KEY.trim();
  const p = resolve(ROOT, "apps/web/.env.local");
  if (!existsSync(p)) throw new Error("COINGECKO_API_KEY not found (env or apps/web/.env.local)");
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*COINGECKO_API_KEY\s*=\s*(.*)\s*$/);
    if (m?.[1]) return m[1].replace(/^['"]|['"]$/g, "").trim();
  }
  throw new Error("COINGECKO_API_KEY not set");
}
const KEY = loadKey();
if (KEY.length < 8) throw new Error("COINGECKO_API_KEY looks empty");
const scrub = (s: string) => s.split(KEY).join("[REDACTED]");

type Cls = "OK" | "EMPTY" | "ENTITLEMENT_DENIED" | "AUTH_FAILURE" | "INVALID_PARAM" | "ASSET_UNSUPPORTED" | "RATE_LIMITED" | "NETWORK_ERROR" | "SKIPPED_AFTER_DENIAL" | "SKIPPED_MISSING_INPUT";
interface Rec {
  id: string; family: string; capability: string; endpoint: string; assetClass: string; asset?: string;
  docTier: string; docUrl: string; requestPath?: string; httpStatus?: number; cgErrorCode?: number | null;
  classification: Cls; latencyMs?: number; bytes?: number; items?: number | null;
  topLevelFields?: string[]; itemFields?: string[]; nullFields?: string[];
  freshness?: { newestSourceTimestamp: string | null; ageSeconds: number | null; field: string | null };
  pagination?: Record<string, unknown>; rateHeaders?: Record<string, string>; note?: string; sample?: string; facts?: Record<string, unknown>;
  calledAt?: string;
}
const recs: Rec[] = [];
const denied = new Set<string>();
let calls = 0;

function errCode(j: any): number | null {
  const c = j?.status?.error_code ?? j?.error_code ?? j?.error?.status?.error_code ?? null;
  return typeof c === "number" ? c : c ? Number(c) : null;
}
const TS_KEY = /(last_updated(_at)?|updated_at|timestamp|published_at|posted_at|block_timestamp|last_traded_at|created_at|time|date)$/i;
function toMs(v: unknown): number | null {
  if (typeof v === "number" && isFinite(v)) return v > 1e12 ? v : v > 1e9 ? v * 1000 : null;
  if (typeof v === "string") { if (/^\d{10,13}$/.test(v)) return toMs(Number(v)); const t = Date.parse(v); return isFinite(t) && t > 1.3e12 ? t : null; }
  return null;
}
function newestTs(j: any): { ms: number | null; field: string | null } {
  let best: number | null = null, field: string | null = null, seen = 0;
  const walk = (o: any, path: string, depth: number) => {
    if (seen++ > 20000 || depth > 7 || o == null) return;
    if (Array.isArray(o)) {
      if (o.length && Array.isArray(o[0]) && toMs(o[0][0]) !== null) { // chart rows [ts, ...] (unix or ISO)
        const ms = toMs(o[o.length - 1][0]); if (ms && ms <= Date.now() + 3600e3 && (!best || ms > best)) { best = ms; field = `${path}[-1][0]`; }
        return;
      }
      for (const x of o.slice(0, 60)) walk(x, path + "[]", depth + 1); return;
    }
    if (typeof o === "object") for (const [k, v] of Object.entries(o)) {
      if (TS_KEY.test(k) && !/created_at/i.test(k)) { const ms = toMs(v); if (ms && ms <= Date.now() + 3600e3 && (!best || ms > best)) { best = ms; field = `${path}.${k}`; } }
      if (typeof v === "object") walk(v, `${path}.${k}`, depth + 1);
    }
  };
  walk(j, "$", 0);
  return { ms: best, field };
}
function nullPaths(o: any, prefix = "", depth = 0, out: string[] = []): string[] {
  if (o == null || typeof o !== "object" || Array.isArray(o) || depth > 3 || out.length > 60) return out;
  for (const [k, v] of Object.entries(o)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v === null) out.push(p); else if (typeof v === "object" && !Array.isArray(v)) nullPaths(v, p, depth + 1, out);
  }
  return out;
}
function firstItem(j: any): { item: any; count: number | null; top: string[] } {
  const top = j && typeof j === "object" && !Array.isArray(j) ? Object.keys(j) : [];
  if (Array.isArray(j)) return { item: j[0], count: j.length, top };
  if (Array.isArray(j?.data)) return { item: j.data[0]?.attributes ?? j.data[0], count: j.data.length, top };
  if (j?.data?.attributes) {
    const a = j.data.attributes; const arrKey = Object.keys(a).find((k) => Array.isArray(a[k]));
    return { item: a, count: arrKey ? a[arrKey].length : 1, top };
  }
  for (const k of ["coins", "tickers", "data", "news", "insights", "items", "results", "exchanges", "rates"]) {
    if (Array.isArray(j?.[k])) return { item: j[k][0], count: j[k].length, top };
  }
  return { item: j, count: j && typeof j === "object" ? 1 : null, top };
}


/** Small, specific value extracts recorded as evidence (keyed by the first two id segments). */
const num = (v: unknown) => (v == null ? null : Number(v));
const FACTS: Record<string, (j: any) => Record<string, unknown>> = {
  "md.simple_price": (j) => Object.fromEntries(Object.entries(j).map(([k, v]: any) => [k, { usd: v.usd, last_updated_at: v.last_updated_at ? new Date(v.last_updated_at * 1000).toISOString() : null }])),
  "md.token_price": (j) => Object.fromEntries(Object.entries(j).map(([k, v]: any) => [k, { usd: v.usd, last_updated_at: v.last_updated_at ? new Date(v.last_updated_at * 1000).toISOString() : null }])),
  "md.coins_markets": (j) => ({ returned: j.map((c: any) => c.id), nullCountsPerCoin: Object.fromEntries(j.map((c: any) => [c.id, Object.entries(c).filter(([, v]) => v === null).map(([k]) => k)])) }),
  "md.coin_detail": (j) => ({ categories: j.categories, platforms: Object.keys(j.platforms ?? {}).length, hasDeveloperData: !!j.developer_data, sentimentUpPct: j.sentiment_votes_up_percentage ?? null, watchlistUsers: j.watchlist_portfolio_users ?? null, ath: j.market_data?.ath?.usd ?? null, fdv: j.market_data?.fully_diluted_valuation?.usd ?? null, maxSupply: j.market_data?.max_supply ?? null }),
  "md.coin_contract": (j) => ({ id: j.id, symbol: j.symbol, usd: j.market_data?.current_price?.usd ?? null }),
  "md.coin_tickers": (j) => ({ tickers: j.tickers?.length, withDepth: j.tickers?.filter((t: any) => t.cost_to_move_up_usd != null).length, trustScores: [...new Set((j.tickers ?? []).map((t: any) => t.trust_score))] }),
  "md.supply_breakdown": (j) => j.supply_data,
  "md.top_gainers_losers": (j) => ({ gainers: j.top_gainers?.length, losers: j.top_losers?.length }),
  "md.categories": (j) => ({ categories: j.length, hasSolanaEcosystem: j.some((c: any) => c.id === "solana-ecosystem"), hasTokenizedStock: j.filter((c: any) => /tokenized|stock|xstock/i.test(c.id)).map((c: any) => c.id).slice(0, 8) }),
  "hist.market_chart": (j) => ({ points: j.prices?.length, first: j.prices?.[0]?.[0] ? new Date(j.prices[0][0]).toISOString() : null, last: j.prices?.at(-1)?.[0] ? new Date(j.prices.at(-1)[0]).toISOString() : null }),
  "hist.market_chart_range": (j) => ({ points: j.prices?.length }),
  "hist.contract_chart": (j) => ({ points: j.prices?.length, minUsd: Math.min(...(j.prices ?? []).map((p: any) => p[1])), maxUsd: Math.max(...(j.prices ?? []).map((p: any) => p[1])) }),
  "hist.ohlc": (j) => ({ candles: j.length, spacingMinutes: j.length > 1 ? (j[1][0] - j[0][0]) / 60000 : null, hasVolume: false }),
  "hist.ohlc_range": (j) => ({ candles: j.length, spacingHours: j.length > 1 ? (j[1][0] - j[0][0]) / 3600000 : null }),
  "hist.global_mcap_chart": (j) => ({ points: j.market_cap_chart?.market_cap?.length }),
  "news.latest": (j) => ({ items: j.length, types: [...new Set(j.map((n: any) => n.type))], sources: [...new Set(j.map((n: any) => n.source_name))], newest: j[0]?.posted_at }),
  "news.coin": (j) => ({ items: j.length, related: j.map((n: any) => n.related_coin_ids), newest: j[0]?.posted_at }),
  "insights.latest": (j) => ({ items: j.length, newest: j[0]?.posted_at, titles: j.slice(0, 3).map((n: any) => n.title) }),
  "insights.coin": (j) => ({ items: j.length, newest: j[0]?.posted_at, oldestInPage: j.at(-1)?.posted_at, titles: j.slice(0, 3).map((n: any) => n.title) }),
  "sentiment.fear_greed": (j) => ({ points: j.fear_and_greed?.length, last: j.fear_and_greed?.at(-1) ? [new Date(j.fear_and_greed.at(-1)[0]).toISOString(), ...j.fear_and_greed.at(-1).slice(1)] : null, spacingHours: j.fear_and_greed?.length > 1 ? (j.fear_and_greed[1][0] - j.fear_and_greed[0][0]) / 3600000 : null }),
  "mf.coins": (j) => ({ items: j.length }),
  "mf.pools": (j) => ({ pools: j.data?.length, names: j.data?.slice(0, 5).map((p: any) => p.attributes?.name) }),
  "sec.token_info": (j) => { const a = j.data?.attributes ?? {}; return { gt_score: a.gt_score, gt_score_details: a.gt_score_details, gt_verified: a.gt_verified, mint_authority: a.mint_authority, freeze_authority: a.freeze_authority, is_honeypot: a.is_honeypot, holders: a.holders, developer_holding_percentage: a.developer_holding_percentage, coingecko_coin_id: a.coingecko_coin_id, categories: a.categories }; },
  "oc.token": (j) => { const a = j.data?.attributes ?? {}; return { price_usd: a.price_usd, fdv_usd: a.fdv_usd, total_reserve_in_usd: a.total_reserve_in_usd, volume_h24: a.volume_usd?.h24, topPoolsIncluded: j.included?.length ?? 0 }; },
  "oc.onchain_price": (j) => j.data?.attributes?.token_prices ?? {},
  "oc.token_pools": (j) => ({ pools: j.data?.length, top: j.data?.slice(0, 3).map((p: any) => ({ name: p.attributes?.name, reserve_usd: p.attributes?.reserve_in_usd, dex: p.relationships?.dex?.data?.id, vol24: p.attributes?.volume_usd?.h24 })) }),
  "oc.dex_pools": (j) => ({ pools: j.data?.length, first: j.data?.[0]?.attributes?.name }),
  "oc.trending_search_pools": (j) => ({ pools: j.data?.length, names: j.data?.map((p: any) => p.attributes?.name) }),
  "oc.categories": (j) => ({ categories: j.data?.length, sample: j.data?.slice(0, 5).map((c: any) => c.id) }),
  "oc.pool_ohlcv": (j) => { const l = j.data?.attributes?.ohlcv_list ?? []; return { candles: l.length, newest: l[0] ? new Date(l[0][0] * 1000).toISOString() : null, hasVolume: l[0]?.length === 6 }; },
  "oc.token_ohlcv": (j) => { const l = j.data?.attributes?.ohlcv_list ?? []; return { candles: l.length, newest: l[0] ? new Date(l[0][0] * 1000).toISOString() : null, hasVolume: l[0]?.length === 6 }; },
  "trades.pool": (j) => ({ trades: j.data?.length, newest: j.data?.[0]?.attributes?.block_timestamp, fields: Object.keys(j.data?.[0]?.attributes ?? {}) }),
  "trades.token": (j) => ({ trades: j.data?.length, newest: j.data?.[0]?.attributes?.block_timestamp, oldestInPage: j.data?.at(-1)?.attributes?.block_timestamp }),
  "traders.top": (j) => { const t = j.data?.attributes?.traders ?? []; return { traders: t.length, labelled: t.filter((x: any) => x.label).length, nullUnrealized: t.filter((x: any) => x.unrealized_pnl_usd == null).length, nullBalance: t.filter((x: any) => x.token_balance == null).length, fields: Object.keys(t[0] ?? {}) }; },
  "liq.events": (j) => ({ events: j.data?.length ?? 0, kinds: [...new Set((j.data ?? []).map((e: any) => e.attributes?.kind))], newest: j.data?.[0]?.attributes?.block_timestamp ?? null, fields: Object.keys(j.data?.[0]?.attributes ?? {}) }),
  "holders.top": (j) => { const h = j.data?.attributes?.holders ?? []; return { holders: h.length, last_updated_at: j.data?.attributes?.last_updated_at, top1Pct: num(h[0]?.percentage), top10Pct: h.slice(0, 10).reduce((s: number, x: any) => s + Number(x.percentage ?? 0), 0), labelled: h.filter((x: any) => x.label).length }; },
  "holders.chart": (j) => { const l = j.data?.attributes?.token_holders_list ?? []; return { points: l.length, first: l[0], last: l.at(-1) }; },
  "wallet.balances": (j) => { const a = j.data?.attributes ?? {}; return { total_value_usd: a.total_value_usd, total_holdings: a.total_holdings, balancesReturned: a.balances?.length, tokenTypes: [...new Set((a.balances ?? []).map((b: any) => b.token_type))] }; },
  "wallet.transfers": (j) => ({ transfers: j.data?.length, newest: j.data?.[0]?.attributes?.block_timestamp, fields: Object.keys(j.data?.[0]?.attributes ?? {}), nextCursor: j.meta?.next_cursor ? "present" : null }),
  "wallet.trades": (j) => ({ trades: j.data?.length ?? 0, newest: j.data?.[0]?.attributes?.block_timestamp ?? null, fields: Object.keys(j.data?.[0]?.attributes ?? {}), nextCursor: j.meta?.next_cursor ? "present" : null }),
  "wallet.pnl": (j) => { const a = j.data?.attributes ?? {}; return { total_realized_pnl_usd: a.total_realized_pnl_usd ?? null, total_unrealized_pnl_usd: a.total_unrealized_pnl_usd ?? null, total_tokens: a.total_tokens ?? 0, tokenStatFields: Object.keys(a.token_stats?.[0] ?? {}) }; },
  "deriv.tickers": (j) => ({ tickers: j.length, perpetual: j.filter((t: any) => t.contract_type === "perpetual").length, withFunding: j.filter((t: any) => t.funding_rate != null).length, withBasis: j.filter((t: any) => t.basis != null).length, withOI: j.filter((t: any) => t.open_interest != null).length, rwaLinked: j.filter((t: any) => t.rwa_id).length, solTickers: j.filter((t: any) => t.coin_id === "solana").length }),
  "deriv.underlyings_list": (j) => ({ underlyings: j.length, types: Object.fromEntries([...new Set(j.map((u: any) => u.underlying_type))].map((t) => [t, j.filter((u: any) => u.underlying_type === t).length])) }),
  "deriv.underlyings": (j) => ({ rows: j.length, sample: j.slice(0, 3).map((u: any) => ({ id: u.id, type: u.underlying_type, oi: u.open_interest, funding_rate: u.funding_rate })) }),
  "deriv.exchanges": (j) => ({ exchanges: j.length, top: j.slice(0, 3).map((e: any) => e.id) }),
  "rwa.list": (j) => ({ rwas: j.length, hasNvidia: j.some((r: any) => r.id === "nvidia"), hasTesla: j.some((r: any) => r.id === "tesla") }),
  "rwa.markets": (j) => ({ rows: j.length, ids: j.map((r: any) => r.id) }),
  "rwa.detail": (j) => ({ keys: Object.keys(j), tokens: Array.isArray(j.tokens) ? j.tokens.length : null, xstockTokens: Array.isArray(j.tokens) ? j.tokens.filter((t: any) => /xstock/i.test(t.id ?? "")).map((t: any) => t.id) : null }),
  "rwa.tickers": (j) => ({ tickers: j.tickers?.length ?? (Array.isArray(j) ? j.length : null), venues: [...new Set((j.tickers ?? []).map((t: any) => t.market?.identifier ?? t.market?.name))].slice(0, 10) }),
  "rwa.market_chart": (j) => ({ keys: Object.keys(j), points: Object.fromEntries(Object.entries(j).map(([k, v]: any) => [k, Array.isArray(v) ? v.length : null])) }),
  "rwa.issuers_list": (j) => ({ issuers: j.length, ids: j.map((i: any) => i.id) }),
  "rwa.issuer": (j) => ({ market_cap: j.market_cap, volume_24h: j.volume_24h, tokens: j.tokens?.length, updated_at: j.updated_at }),
};

interface Spec { id: string; family: string; capability: string; endpoint: string; path: string; params?: Record<string, string | number | boolean>; assetClass: string; asset?: string; docTier: string; doc: string; assetSpecific?: boolean }
const DOC = (slug: string) => `https://docs.coingecko.com/reference/${slug}`;

async function call(s: Spec): Promise<any> {
  const base: Rec = { id: s.id, family: s.family, capability: s.capability, endpoint: s.endpoint, assetClass: s.assetClass, asset: s.asset, docTier: s.docTier, docUrl: s.doc, classification: "OK" };
  if (denied.has(s.family)) { recs.push({ ...base, classification: "SKIPPED_AFTER_DENIAL", note: "earlier call in this family returned 401/403; not retried" }); return null; }
  if (calls >= MAX_CALLS) { recs.push({ ...base, classification: "SKIPPED_MISSING_INPUT", note: "local call cap reached" }); return null; }
  const qs = Object.entries(s.params ?? {}).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&");
  const url = `${BASE}${s.path}${qs ? `?${qs}` : ""}`;
  base.requestPath = s.path + (qs ? `?${qs}` : "");
  base.calledAt = new Date().toISOString();
  calls++;
  const t0 = performance.now();
  let res: Response, text: string;
  try {
    const ctrl = new AbortController(); const to = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    res = await fetch(url, { headers: { accept: "application/json", "x-cg-pro-api-key": KEY, "user-agent": UA }, signal: ctrl.signal });
    text = await res.text(); clearTimeout(to);
  } catch (e) {
    recs.push({ ...base, classification: "NETWORK_ERROR", latencyMs: Math.round(performance.now() - t0), note: scrub(String((e as Error).message)).slice(0, 200) });
    return null;
  }
  const latencyMs = Math.round(performance.now() - t0);
  let j: any = null; try { j = JSON.parse(text); } catch { /* non-JSON */ }
  const code = errCode(j);
  const rateHeaders: Record<string, string> = {};
  res.headers.forEach((v, k) => { if (/rate|limit|credit|remaining|cache-control|^age$|x-cg|^link$|per-page|^total$/i.test(k) && !/key/i.test(k)) rateHeaders[k] = scrub(v); });
  let cls: Cls;
  if (res.status === 200) {
    const fi = firstItem(j);
    cls = fi.count === 0 || j == null || (typeof j === "object" && !Array.isArray(j) && Object.keys(j).length === 0) ? "EMPTY" : "OK";
  } else if (res.status === 401 && (code === 10002 || code === 10010 || code === 10011)) cls = "AUTH_FAILURE";
  else if (res.status === 401 || res.status === 403 || code === 10005) cls = "ENTITLEMENT_DENIED";
  else if (res.status === 429) cls = "RATE_LIMITED";
  else if (res.status === 404) cls = s.assetSpecific ? "ASSET_UNSUPPORTED" : "INVALID_PARAM";
  else if (res.status === 400 || res.status === 422 || code === 10014) cls = "INVALID_PARAM";
  else cls = "NETWORK_ERROR";
  if (cls === "ENTITLEMENT_DENIED" || cls === "AUTH_FAILURE") denied.add(s.family);
  const rec: Rec = { ...base, httpStatus: res.status, cgErrorCode: code, classification: cls, latencyMs, bytes: text.length, rateHeaders };
  if (res.status === 200 && j != null) {
    const fi = firstItem(j);
    const nt = newestTs(j);
    rec.items = fi.count;
    rec.topLevelFields = fi.top.slice(0, 40);
    rec.itemFields = fi.item && typeof fi.item === "object" && !Array.isArray(fi.item) ? Object.keys(fi.item).slice(0, 80) : undefined;
    rec.nullFields = nullPaths(fi.item);
    rec.freshness = { newestSourceTimestamp: nt.ms ? new Date(nt.ms).toISOString() : null, ageSeconds: nt.ms ? Math.round((Date.now() - nt.ms) / 1000) : null, field: nt.field };
    const meta = j?.meta ?? j?.links ?? null;
    rec.pagination = { metaKeys: meta && typeof meta === "object" ? Object.keys(meta) : [], nextCursor: j?.meta?.next_cursor !== undefined ? (j.meta.next_cursor ? "present" : null) : undefined, pageParam: s.params && ("page" in s.params) ? s.params.page : undefined, perPageParam: s.params?.per_page };
    rec.sample = scrub(JSON.stringify(fi.item ?? null)).slice(0, 1200);
    try { const f = FACTS[s.id.split(".").slice(0, 2).join(".")]?.(j); if (f) rec.facts = f; } catch { /* best effort */ }
  } else {
    rec.note = scrub(text).slice(0, 300);
  }
  recs.push(rec);
  await new Promise((r) => setTimeout(r, 200));
  return res.status === 200 ? j : null;
}

async function wsHandshake() {
  const rec: Rec = { id: "ws.handshake", family: "websocket", capability: "WebSocket access", endpoint: "wss://stream.coingecko.com/v1 (connect only)", assetClass: "n/a", docTier: "Basic+ (beta)", docUrl: "https://docs.coingecko.com/websocket/index", classification: "OK", calledAt: new Date().toISOString() };
  const t0 = performance.now();
  const msgs: string[] = [];
  const outcome = await new Promise<string>((done) => {
    let ws: WebSocket;
    try { ws = new WebSocket(`wss://stream.coingecko.com/v1?x_cg_pro_api_key=${encodeURIComponent(KEY)}`); } catch (e) { return done("ctor_error:" + (e as Error).message); }
    const to = setTimeout(() => { try { ws.close(); } catch {} done(msgs.length ? "messages" : "timeout"); }, 8000);
    ws.onmessage = (ev) => { msgs.push(scrub(String(ev.data)).slice(0, 300)); if (msgs.length >= 2) { clearTimeout(to); ws.close(); done("messages"); } };
    ws.onerror = () => { clearTimeout(to); done("error"); };
    ws.onclose = (ev) => { clearTimeout(to); done(msgs.length ? "messages" : `closed:${ev.code}`); };
  });
  rec.latencyMs = Math.round(performance.now() - t0);
  const established = msgs.some((m) => /"code"\s*:\s*3000|welcome/i.test(m));
  rec.classification = established ? "OK" : outcome === "error" || outcome.startsWith("closed") ? "ENTITLEMENT_DENIED" : "NETWORK_ERROR";
  rec.note = scrub(`outcome=${outcome}; no channel subscribed (handshake only, 0.1 credit/response applies only to streamed responses)`);
  rec.sample = msgs.join(" | ").replace(/"(uuid|sid)"\s*:\s*"[^"]+"/g, '"$1":"[session-id]"');
  recs.push(rec);
}

const SOL = { BONK: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", WIF: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", USDC: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", NVDAX: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", JUP: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" };
const EVM_DOC_WALLET = "0x4b3f1048c55faa0c0873e249e541139360501f2a"; // the docs' own example address

let topTraders: any = null;
async function main() {
  const started = new Date().toISOString();
  const keyBefore = await call({ id: "usage.key.before", family: "usage", capability: "API usage and rate limits", endpoint: "/key", path: "/key", assetClass: "n/a", docTier: "Paid", doc: DOC("api-usage") });
  const S = (x: Spec) => call(x);
  const ON = "onchain";
  // --- Market data & fundamentals
  await S({ id: "md.simple_price.multi", family: "market", capability: "Market data", endpoint: "/simple/price", path: "/simple/price", params: { ids: "bitcoin,solana,bonk,nvidia-xstock,usd-coin", vs_currencies: "usd", include_market_cap: true, include_24hr_vol: true, include_24hr_change: true, include_last_updated_at: true }, assetClass: "listed+longtail+equity+stable", docTier: "All", doc: DOC("simple-price") });
  await S({ id: "md.token_price.solana", family: "market", capability: "Market data", endpoint: "/simple/token_price/{id}", path: "/simple/token_price/solana", params: { contract_addresses: `${SOL.BONK},${SOL.NVDAX},${SOL.USDC}`, vs_currencies: "usd", include_last_updated_at: true }, assetClass: "longtail+equity+stable", docTier: "All", doc: DOC("simple-token-price"), assetSpecific: true });
  await S({ id: "md.coins_markets", family: "market", capability: "Market data", endpoint: "/coins/markets", path: "/coins/markets", params: { vs_currency: "usd", ids: "bitcoin,solana,bonk,dogwifcoin,nvidia-xstock,usd-coin", price_change_percentage: "1h,24h,7d" }, assetClass: "listed+longtail+equity+stable", docTier: "All", doc: DOC("coins-markets") });
  await S({ id: "md.coin_detail.solana", family: "market", capability: "Token fundamentals", endpoint: "/coins/{id}", path: "/coins/solana", params: { localization: false, tickers: false, community_data: false, developer_data: true }, assetClass: "listed", asset: "solana", docTier: "All", doc: DOC("coins-id"), assetSpecific: true });
  await S({ id: "md.coin_detail.nvidia-xstock", family: "market", capability: "Token fundamentals", endpoint: "/coins/{id}", path: "/coins/nvidia-xstock", params: { localization: false, tickers: false, community_data: false, developer_data: false }, assetClass: "equity", asset: "nvidia-xstock", docTier: "All", doc: DOC("coins-id"), assetSpecific: true });
  await S({ id: "md.coin_contract.wif", family: "market", capability: "Token fundamentals", endpoint: "/coins/{id}/contract/{contract_address}", path: `/coins/solana/contract/${SOL.WIF}`, assetClass: "longtail", asset: "WIF mint", docTier: "All", doc: DOC("coins-contract-address"), assetSpecific: true });
  await S({ id: "md.coin_tickers.bonk", family: "market", capability: "Market data", endpoint: "/coins/{id}/tickers", path: "/coins/bonk/tickers", params: { depth: true, page: 1 }, assetClass: "longtail", asset: "bonk", docTier: "All", doc: DOC("coins-id-tickers"), assetSpecific: true });
  await S({ id: "md.supply_breakdown.solana", family: "market_analyst", capability: "Token fundamentals", endpoint: "/coins/{id}/supply_breakdown", path: "/coins/solana/supply_breakdown", assetClass: "listed", asset: "solana", docTier: "Analyst+", doc: "https://docs.coingecko.com/reference/endpoint-overview", assetSpecific: true });
  await S({ id: "md.top_gainers_losers", family: "market_analyst", capability: "Market data", endpoint: "/coins/top_gainers_losers", path: "/coins/top_gainers_losers", params: { vs_currency: "usd", duration: "24h" }, assetClass: "listed", docTier: "Analyst+", doc: DOC("coins-top-gainers-losers") });
  await S({ id: "md.coins_list_new", family: "market_analyst", capability: "Market data", endpoint: "/coins/list/new", path: "/coins/list/new", assetClass: "listed", docTier: "Analyst+", doc: DOC("coins-list-new") });
  await S({ id: "md.categories", family: "market", capability: "Market narratives", endpoint: "/coins/categories", path: "/coins/categories", assetClass: "n/a", docTier: "All", doc: DOC("coins-categories") });
  await S({ id: "md.trending", family: "market", capability: "Market narratives", endpoint: "/search/trending", path: "/search/trending", assetClass: "n/a", docTier: "All", doc: DOC("trending-search") });
  await S({ id: "md.global", family: "global", capability: "Global market", endpoint: "/global", path: "/global", assetClass: "n/a", docTier: "All", doc: DOC("crypto-global") });
  // --- Historical & OHLC
  await S({ id: "hist.market_chart.bitcoin", family: "history", capability: "Historical market data", endpoint: "/coins/{id}/market_chart", path: "/coins/bitcoin/market_chart", params: { vs_currency: "usd", days: 30 }, assetClass: "listed", asset: "bitcoin", docTier: "All", doc: DOC("coins-id-market-chart"), assetSpecific: true });
  await S({ id: "hist.market_chart.nvidia-xstock", family: "history", capability: "Historical market data", endpoint: "/coins/{id}/market_chart", path: "/coins/nvidia-xstock/market_chart", params: { vs_currency: "usd", days: 30 }, assetClass: "equity", asset: "nvidia-xstock", docTier: "All", doc: DOC("coins-id-market-chart"), assetSpecific: true });
  const now = Math.floor(Date.now() / 1000);
  await S({ id: "hist.market_chart_range.bonk", family: "history", capability: "Historical market data", endpoint: "/coins/{id}/market_chart/range", path: "/coins/bonk/market_chart/range", params: { vs_currency: "usd", from: now - 7 * 86400, to: now }, assetClass: "longtail", asset: "bonk", docTier: "All", doc: DOC("coins-id-market-chart-range"), assetSpecific: true });
  await S({ id: "hist.contract_chart.usdc", family: "history", capability: "Historical market data", endpoint: "/coins/{id}/contract/{addr}/market_chart", path: `/coins/solana/contract/${SOL.USDC}/market_chart`, params: { vs_currency: "usd", days: 7 }, assetClass: "stable", asset: "USDC mint", docTier: "All", doc: DOC("contract-address-market-chart"), assetSpecific: true });
  await S({ id: "hist.ohlc.solana", family: "history", capability: "OHLC", endpoint: "/coins/{id}/ohlc", path: "/coins/solana/ohlc", params: { vs_currency: "usd", days: 1 }, assetClass: "listed", asset: "solana", docTier: "All", doc: DOC("coins-id-ohlc"), assetSpecific: true });
  await S({ id: "hist.ohlc_range.solana", family: "history_analyst", capability: "OHLC", endpoint: "/coins/{id}/ohlc/range", path: "/coins/solana/ohlc/range", params: { vs_currency: "usd", from: now - 30 * 86400, to: now, interval: "daily" }, assetClass: "listed", asset: "solana", docTier: "Analyst+", doc: DOC("coins-id-ohlc-range"), assetSpecific: true });
  await S({ id: "hist.history.solana", family: "history", capability: "Historical market data", endpoint: "/coins/{id}/history", path: "/coins/solana/history", params: { date: "01-11-2026", localization: false }, assetClass: "listed", asset: "solana", docTier: "All", doc: DOC("coins-id-history"), assetSpecific: true });
  await S({ id: "hist.circ_supply_chart.solana", family: "history_enterprise", capability: "Historical market data", endpoint: "/coins/{id}/circulating_supply_chart", path: "/coins/solana/circulating_supply_chart", params: { days: 30 }, assetClass: "listed", asset: "solana", docTier: "Enterprise", doc: DOC("coins-id-circulating-supply-chart"), assetSpecific: true });
  await S({ id: "hist.global_mcap_chart", family: "global_analyst", capability: "Global market", endpoint: "/global/market_cap_chart", path: "/global/market_cap_chart", params: { days: 30, vs_currency: "usd" }, assetClass: "n/a", docTier: "Analyst+", doc: DOC("global-market-cap-chart") });
  // --- News & Insights & Fear/Greed
  await S({ id: "news.latest", family: "news", capability: "Cryptocurrency news", endpoint: "/news", path: "/news", params: { per_page: 5, page: 1 }, assetClass: "n/a", docTier: "Analyst+", doc: DOC("news") });
  await S({ id: "news.coin.solana", family: "news", capability: "Cryptocurrency news", endpoint: "/news?coin_id=", path: "/news", params: { coin_id: "solana", per_page: 5, page: 1 }, assetClass: "listed", asset: "solana", docTier: "Analyst+", doc: DOC("news") });
  await S({ id: "insights.latest", family: "insights", capability: "Coin Insights AI", endpoint: "/insights", path: "/insights", params: { per_page: 5, page: 1 }, assetClass: "n/a", docTier: "Analyst+", doc: DOC("insights") });
  await S({ id: "insights.coin.solana", family: "insights", capability: "Coin Insights AI", endpoint: "/insights?coin_id=", path: "/insights", params: { coin_id: "solana", per_page: 5, page: 1 }, assetClass: "listed", asset: "solana", docTier: "Analyst+", doc: DOC("insights") });
  await S({ id: "insights.coin.nvidia-xstock", family: "insights", capability: "Coin Insights AI", endpoint: "/insights?coin_id=", path: "/insights", params: { coin_id: "nvidia-xstock", per_page: 5, page: 1 }, assetClass: "equity", asset: "nvidia-xstock", docTier: "Analyst+", doc: DOC("insights") });
  await S({ id: "sentiment.fear_greed.30d", family: "sentiment", capability: "Global sentiment / Fear & Greed", endpoint: "/global/fear_and_greed_chart", path: "/global/fear_and_greed_chart", params: { days: "30" }, assetClass: "n/a", docTier: "Analyst+", doc: DOC("global-fear-and-greed-chart") });
  // --- Megafilters
  await S({ id: "mf.coins", family: "megafilter", capability: "Coin megafilter", endpoint: "/coins/megafilter", path: "/coins/megafilter", params: { vs_currency: "usd", per_page: 10, page: 1 }, assetClass: "listed", docTier: "Analyst+", doc: DOC("coins-megafilter") });
  await S({ id: "mf.pools.solana", family: "megafilter", capability: "Pool megafilter", endpoint: "/onchain/pools/megafilter", path: "/onchain/pools/megafilter", params: { networks: "solana", checks: "good_gt_score", sort: "h24_volume_usd_desc", page: 1 }, assetClass: "longtail", docTier: "Analyst+", doc: DOC("pools-megafilter") });
  // --- On-chain token data, security / GT score
  const tokInfo = await S({ id: "sec.token_info.bonk", family: ON, capability: "Token security & GT score", endpoint: "/onchain/networks/{network}/tokens/{address}/info", path: `/onchain/networks/solana/tokens/${SOL.BONK}/info`, assetClass: "longtail", asset: "BONK mint", docTier: "All", doc: DOC("token-info-contract-address"), assetSpecific: true });
  void tokInfo;
  await S({ id: "sec.token_info.nvdax", family: ON, capability: "Token security & GT score", endpoint: "/onchain/networks/{network}/tokens/{address}/info", path: `/onchain/networks/solana/tokens/${SOL.NVDAX}/info`, assetClass: "equity", asset: "NVDAx mint", docTier: "All", doc: DOC("token-info-contract-address"), assetSpecific: true });
  await S({ id: "sec.token_info.usdc", family: ON, capability: "Token security & GT score", endpoint: "/onchain/networks/{network}/tokens/{address}/info", path: `/onchain/networks/solana/tokens/${SOL.USDC}/info`, assetClass: "stable", asset: "USDC mint", docTier: "All", doc: DOC("token-info-contract-address"), assetSpecific: true });
  await S({ id: "oc.token.wif", family: ON, capability: "On-chain token data", endpoint: "/onchain/networks/{network}/tokens/{address}", path: `/onchain/networks/solana/tokens/${SOL.WIF}`, params: { include: "top_pools" }, assetClass: "longtail", asset: "WIF mint", docTier: "All", doc: DOC("token-data-contract-address"), assetSpecific: true });
  await S({ id: "oc.onchain_price.multi", family: ON, capability: "Market data (on-chain)", endpoint: "/onchain/simple/networks/{network}/token_price/{addresses}", path: `/onchain/simple/networks/solana/token_price/${SOL.BONK},${SOL.NVDAX},${SOL.USDC}`, assetClass: "longtail+equity+stable", docTier: "All", doc: DOC("onchain-simple-price"), assetSpecific: true });
  const bonkPools = await S({ id: "oc.token_pools.bonk", family: ON, capability: "On-chain pools", endpoint: "/onchain/networks/{network}/tokens/{address}/pools", path: `/onchain/networks/solana/tokens/${SOL.BONK}/pools`, params: { page: 1 }, assetClass: "longtail", asset: "BONK mint", docTier: "All", doc: DOC("top-pools-contract-address"), assetSpecific: true });
  const pool = bonkPools?.data?.[0]?.attributes?.address as string | undefined;
  const nvdaPools = await S({ id: "oc.token_pools.nvdax", family: ON, capability: "On-chain pools", endpoint: "/onchain/networks/{network}/tokens/{address}/pools", path: `/onchain/networks/solana/tokens/${SOL.NVDAX}/pools`, params: { page: 1 }, assetClass: "equity", asset: "NVDAx mint", docTier: "All", doc: DOC("top-pools-contract-address"), assetSpecific: true });
  void nvdaPools;
  await S({ id: "oc.trending_search_pools", family: "onchain_analyst", capability: "Market narratives", endpoint: "/onchain/pools/trending_search", path: "/onchain/pools/trending_search", assetClass: "longtail", docTier: "Analyst+", doc: DOC("trending-search-pools") });
  await S({ id: "oc.categories", family: "onchain_analyst", capability: "Market narratives", endpoint: "/onchain/categories", path: "/onchain/categories", assetClass: "n/a", docTier: "Analyst+", doc: DOC("categories-list") });
  // --- Charts / trades / liquidity
  if (pool) {
    await S({ id: "oc.pool_ohlcv.bonk", family: ON, capability: "OHLC (on-chain)", endpoint: "/onchain/networks/{network}/pools/{pool}/ohlcv/{timeframe}", path: `/onchain/networks/solana/pools/${pool}/ohlcv/hour`, params: { aggregate: 1, limit: 24 }, assetClass: "longtail", asset: "BONK top pool", docTier: "All", doc: DOC("pool-ohlcv-contract-address"), assetSpecific: true });
    await S({ id: "trades.pool.bonk", family: ON, capability: "Token trades", endpoint: "/onchain/networks/{network}/pools/{pool}/trades", path: `/onchain/networks/solana/pools/${pool}/trades`, assetClass: "longtail", asset: "BONK top pool", docTier: "All", doc: DOC("pool-trades-contract-address"), assetSpecific: true });
  } else recs.push({ id: "oc.pool_ohlcv.bonk", family: ON, capability: "OHLC (on-chain)", endpoint: "/onchain/.../ohlcv", assetClass: "longtail", docTier: "All", docUrl: DOC("pool-ohlcv-contract-address"), classification: "SKIPPED_MISSING_INPUT", note: "no BONK pool address" });
  await S({ id: "oc.token_ohlcv.bonk", family: "trades_analyst", capability: "OHLC (on-chain)", endpoint: "/onchain/networks/{network}/tokens/{token}/ohlcv/{timeframe}", path: `/onchain/networks/solana/tokens/${SOL.BONK}/ohlcv/day`, params: { limit: 30 }, assetClass: "longtail", asset: "BONK mint", docTier: "Analyst+", doc: DOC("token-ohlcv-token-address"), assetSpecific: true });
  await S({ id: "trades.token.bonk", family: "trades_analyst", capability: "Token trades", endpoint: "/onchain/networks/{network}/tokens/{token}/trades", path: `/onchain/networks/solana/tokens/${SOL.BONK}/trades`, assetClass: "longtail", asset: "BONK mint", docTier: "Analyst+", doc: DOC("token-trades-contract-address"), assetSpecific: true });
  await S({ id: "trades.token.nvdax", family: "trades_analyst", capability: "Token trades", endpoint: "/onchain/networks/{network}/tokens/{token}/trades", path: `/onchain/networks/solana/tokens/${SOL.NVDAX}/trades`, assetClass: "equity", asset: "NVDAx mint", docTier: "Analyst+", doc: DOC("token-trades-contract-address"), assetSpecific: true });
  await S({ id: "traders.top.bonk", family: "traders", capability: "Top traders", endpoint: "/onchain/networks/{network_id}/tokens/{token}/top_traders", path: `/onchain/networks/solana/tokens/${SOL.BONK}/top_traders`, params: { traders: 10 }, assetClass: "longtail", asset: "BONK mint", docTier: "Analyst+ (beta)", doc: DOC("top-token-traders-token-address"), assetSpecific: true });
  await S({ id: "traders.top.wif", family: "traders", capability: "Top traders", endpoint: "/onchain/networks/{network_id}/tokens/{token}/top_traders", path: `/onchain/networks/solana/tokens/${SOL.WIF}/top_traders`, params: { traders: 10 }, assetClass: "longtail", asset: "WIF mint", docTier: "Analyst+ (beta)", doc: DOC("top-token-traders-token-address"), assetSpecific: true });
  topTraders = await S({ id: "traders.top.nvdax", family: "traders", capability: "Top traders", endpoint: "/onchain/networks/{network_id}/tokens/{token}/top_traders", path: `/onchain/networks/solana/tokens/${SOL.NVDAX}/top_traders`, params: { traders: 10 }, assetClass: "equity", asset: "NVDAx mint", docTier: "Analyst+ (beta)", doc: DOC("top-token-traders-token-address"), assetSpecific: true });
  // liquidity events: Solana support is PumpSwap + Meteora DAMM v2 pools only (per docs)
  const dexes = await S({ id: "oc.dexes.solana", family: ON, capability: "On-chain pools", endpoint: "/onchain/networks/{network}/dexes", path: "/onchain/networks/solana/dexes", params: { page: 1 }, assetClass: "n/a", docTier: "All", doc: DOC("dexes-list") });
  const dexIds: string[] = (dexes?.data ?? []).map((d: any) => d.id);
  const pumpDex = dexIds.find((d) => /pump.*(swap|amm)/i.test(d)) ?? dexIds.find((d) => /meteora.*(damm|v2)/i.test(d));
  let lePool: string | undefined;
  if (pumpDex) {
    const dp = await S({ id: `oc.dex_pools.${pumpDex}`, family: ON, capability: "On-chain pools", endpoint: "/onchain/networks/{network}/dexes/{dex}/pools", path: `/onchain/networks/solana/dexes/${pumpDex}/pools`, params: { page: 1 }, assetClass: "longtail", docTier: "All", doc: DOC("top-pools-dex") });
    lePool = dp?.data?.[0]?.attributes?.address;
  }
  if (lePool) await S({ id: "liq.events.pumpswap", family: "liquidity", capability: "Liquidity events", endpoint: "/onchain/networks/{network}/pools/{pool}/liquidity_events", path: `/onchain/networks/solana/pools/${lePool}/liquidity_events`, params: { per_page: 20 }, assetClass: "longtail", asset: `${pumpDex} top pool`, docTier: "Analyst+", doc: DOC("pool-liquidity-events-contract-address"), assetSpecific: true });
  else recs.push({ id: "liq.events.pumpswap", family: "liquidity", capability: "Liquidity events", endpoint: "/onchain/.../liquidity_events", assetClass: "longtail", docTier: "Analyst+", docUrl: DOC("pool-liquidity-events-contract-address"), classification: "SKIPPED_MISSING_INPUT", note: `no PumpSwap/Meteora DAMM v2 dex id found (dexes page 1: ${dexIds.slice(0, 40).join(",")})` });
  const meteoraDex = dexIds.find((d) => /meteora.*damm.*v2|meteora-damm-v2/i.test(d));
  if (meteoraDex) {
    const mp = await S({ id: `oc.dex_pools.${meteoraDex}`, family: ON, capability: "On-chain pools", endpoint: "/onchain/networks/{network}/dexes/{dex}/pools", path: `/onchain/networks/solana/dexes/${meteoraDex}/pools`, params: { page: 1 }, assetClass: "longtail", docTier: "All", doc: DOC("top-pools-dex") });
    const mPool = mp?.data?.[0]?.attributes?.address;
    if (mPool) await S({ id: "liq.events.meteora_damm_v2", family: "liquidity", capability: "Liquidity events", endpoint: "/onchain/networks/{network}/pools/{pool}/liquidity_events", path: `/onchain/networks/solana/pools/${mPool}/liquidity_events`, params: { per_page: 20 }, assetClass: "longtail", asset: `${meteoraDex} top pool`, docTier: "Analyst+", doc: DOC("pool-liquidity-events-contract-address"), assetSpecific: true });
  } else recs.push({ id: "liq.events.meteora_damm_v2", family: "liquidity", capability: "Liquidity events", endpoint: "/onchain/.../liquidity_events", assetClass: "longtail", docTier: "Analyst+", docUrl: DOC("pool-liquidity-events-contract-address"), classification: "SKIPPED_MISSING_INPUT", note: `no meteora DAMM v2 dex id on dexes page 1: ${dexIds.filter((d) => /meteora/i.test(d)).join(",")}` });
  if (pool) await S({ id: "liq.events.bonk_top_pool", family: "liquidity", capability: "Liquidity events", endpoint: "/onchain/networks/{network}/pools/{pool}/liquidity_events", path: `/onchain/networks/solana/pools/${pool}/liquidity_events`, params: { per_page: 20 }, assetClass: "longtail", asset: "BONK top pool (likely unsupported DEX)", docTier: "Analyst+", doc: DOC("pool-liquidity-events-contract-address"), assetSpecific: true });
  // --- Holders
  const holders = await S({ id: "holders.top.bonk", family: "holders", capability: "Top holders", endpoint: "/onchain/networks/{network}/tokens/{address}/top_holders", path: `/onchain/networks/solana/tokens/${SOL.BONK}/top_holders`, params: { holders: 20 }, assetClass: "longtail", asset: "BONK mint", docTier: "Analyst+ (beta)", doc: DOC("top-token-holders-token-address"), assetSpecific: true });
  await S({ id: "holders.top.nvdax", family: "holders", capability: "Top holders", endpoint: "/onchain/networks/{network}/tokens/{address}/top_holders", path: `/onchain/networks/solana/tokens/${SOL.NVDAX}/top_holders`, params: { holders: 20 }, assetClass: "equity", asset: "NVDAx mint", docTier: "Analyst+ (beta)", doc: DOC("top-token-holders-token-address"), assetSpecific: true });
  await S({ id: "holders.top.usdc", family: "holders", capability: "Top holders", endpoint: "/onchain/networks/{network}/tokens/{address}/top_holders", path: `/onchain/networks/solana/tokens/${SOL.USDC}/top_holders`, params: { holders: 10 }, assetClass: "stable", asset: "USDC mint", docTier: "Analyst+ (beta)", doc: DOC("top-token-holders-token-address"), assetSpecific: true });
  await S({ id: "holders.chart.bonk", family: "holders_chart", capability: "Historical holder charts", endpoint: "/onchain/networks/{network}/tokens/{token}/holders_chart", path: `/onchain/networks/solana/tokens/${SOL.BONK}/holders_chart`, params: { days: 30 }, assetClass: "longtail", asset: "BONK mint", docTier: "Analyst+", doc: DOC("token-holders-chart-token-address"), assetSpecific: true });
  await S({ id: "holders.chart.nvdax", family: "holders_chart", capability: "Historical holder charts", endpoint: "/onchain/networks/{network}/tokens/{token}/holders_chart", path: `/onchain/networks/solana/tokens/${SOL.NVDAX}/holders_chart`, params: { days: 30 }, assetClass: "equity", asset: "NVDAx mint", docTier: "Analyst+", doc: DOC("token-holders-chart-token-address"), assetSpecific: true });
  // --- Wallets: a public Solana address taken from BONK top holders (non-program), plus the docs' EVM example
  const hl: any[] = holders?.data?.attributes?.holders ?? [];
  const solWallet: string | undefined = (hl.find((h) => h?.address && !h?.label) ?? hl[0])?.address;
  if (solWallet) {
    await S({ id: "wallet.balances.solana", family: "wallet", capability: "Wallet balances", endpoint: "/onchain/wallets/{address}/balances", path: `/onchain/wallets/${solWallet}/balances`, params: { networks: "solana", per_page: 10 }, assetClass: "longtail", asset: "public BONK top-holder wallet", docTier: "Analyst+", doc: DOC("wallet-token-balances"), assetSpecific: true });
    await S({ id: "wallet.transfers.solana", family: "wallet", capability: "Wallet transfers", endpoint: "/onchain/networks/{network}/wallets/{address}/transfers", path: `/onchain/networks/solana/wallets/${solWallet}/transfers`, params: { per_page: 10 }, assetClass: "longtail", asset: "public BONK top-holder wallet", docTier: "Analyst+", doc: DOC("wallet-token-transfers"), assetSpecific: true });
    await S({ id: "wallet.trades.solana", family: "wallet", capability: "Wallet trades", endpoint: "/onchain/networks/{network}/wallets/{address}/trades", path: `/onchain/networks/solana/wallets/${solWallet}/trades`, params: { per_page: 10 }, assetClass: "longtail", asset: "public BONK top-holder wallet", docTier: "Analyst+", doc: DOC("wallet-trades"), assetSpecific: true });
    await S({ id: "wallet.pnl.solana", family: "wallet", capability: "Wallet P&L", endpoint: "/onchain/wallets/{address}/pnl", path: `/onchain/wallets/${solWallet}/pnl`, params: { networks: "solana", per_page: 10 }, assetClass: "longtail", asset: "public BONK top-holder wallet", docTier: "Analyst+", doc: DOC("wallet-pnl"), assetSpecific: true });
  } else recs.push({ id: "wallet.solana", family: "wallet", capability: "Wallet balances/transfers/trades/P&L", endpoint: "/onchain/wallets/*", assetClass: "n/a", docTier: "Analyst+", docUrl: DOC("wallet-token-balances"), classification: "SKIPPED_MISSING_INPUT", note: "no public Solana wallet from holders call" });
  const activeWallet: string | undefined = topTraders?.data?.attributes?.traders?.[0]?.address;
  if (activeWallet) {
    await S({ id: "wallet.trades.solana_active", family: "wallet", capability: "Wallet trades", endpoint: "/onchain/networks/{network}/wallets/{address}/trades", path: `/onchain/networks/solana/wallets/${activeWallet}/trades`, params: { per_page: 10 }, assetClass: "equity", asset: "public NVDAx top-trader wallet", docTier: "Analyst+", doc: DOC("wallet-trades"), assetSpecific: true });
    await S({ id: "wallet.pnl.solana_active", family: "wallet", capability: "Wallet P&L", endpoint: "/onchain/wallets/{address}/pnl", path: `/onchain/wallets/${activeWallet}/pnl`, params: { networks: "solana", per_page: 10 }, assetClass: "equity", asset: "public NVDAx top-trader wallet", docTier: "Analyst+", doc: DOC("wallet-pnl"), assetSpecific: true });
  }
  await S({ id: "wallet.pnl.evm_doc_example", family: "wallet", capability: "Wallet P&L", endpoint: "/onchain/wallets/{address}/pnl", path: `/onchain/wallets/${EVM_DOC_WALLET}/pnl`, params: { networks: "eth,base", per_page: 10 }, assetClass: "evm (docs example wallet)", asset: "docs example address", docTier: "Analyst+", doc: DOC("wallet-pnl"), assetSpecific: true });
  // --- Derivatives
  const derivs = await S({ id: "deriv.tickers", family: "derivatives", capability: "Derivatives funding/basis/OI", endpoint: "/derivatives", path: "/derivatives", assetClass: "listed+equity", docTier: "All", doc: DOC("derivatives-tickers") });
  void derivs;
  await S({ id: "deriv.underlyings_list", family: "derivatives", capability: "Derivatives funding/basis/OI", endpoint: "/derivatives/underlyings/list", path: "/derivatives/underlyings/list", assetClass: "listed+equity", docTier: "All", doc: DOC("derivatives-underlyings-list") });
  await S({ id: "deriv.underlyings.sol_btc", family: "derivatives_analyst", capability: "Derivatives funding/basis/OI", endpoint: "/derivatives/underlyings", path: "/derivatives/underlyings", params: { coin_ids: "bitcoin,solana", per_page: 10 }, assetClass: "listed", docTier: "Analyst+", doc: DOC("derivatives-underlyings") });
  await S({ id: "deriv.underlyings.rwa", family: "derivatives_analyst", capability: "Derivatives funding/basis/OI", endpoint: "/derivatives/underlyings", path: "/derivatives/underlyings", params: { underlying_type: "rwa", per_page: 10 }, assetClass: "equity", docTier: "Analyst+", doc: DOC("derivatives-underlyings") });
  await S({ id: "deriv.exchanges", family: "derivatives", capability: "Derivatives funding/basis/OI", endpoint: "/derivatives/exchanges", path: "/derivatives/exchanges", params: { per_page: 10 }, assetClass: "n/a", docTier: "All", doc: DOC("derivatives-exchanges") });
  // --- RWA
  const rwaList = await S({ id: "rwa.list", family: "rwa", capability: "RWA markets/issuers", endpoint: "/rwas/list", path: "/rwas/list", assetClass: "equity", docTier: "All", doc: DOC("rwas-list") });
  await S({ id: "rwa.markets.stock", family: "rwa", capability: "RWA markets/issuers", endpoint: "/rwas/markets", path: "/rwas/markets", params: { asset_type: "stock", per_page: 10, page: 1 }, assetClass: "equity", docTier: "All", doc: DOC("rwas-markets") });
  const rl: any[] = Array.isArray(rwaList) ? rwaList : [];
  const rwaId: string | undefined = (rl.find((r) => r.id === "nvidia") ?? rl.find((r) => /^nvidia/i.test(r.name ?? "")) ?? rl[0])?.id;
  if (rwaId) {
    await S({ id: `rwa.detail.${rwaId}`, family: "rwa", capability: "RWA markets/issuers", endpoint: "/rwas/{id}", path: `/rwas/${rwaId}`, assetClass: "equity", asset: rwaId, docTier: "All", doc: DOC("rwas-id"), assetSpecific: true });
    await S({ id: `rwa.tickers.${rwaId}`, family: "rwa", capability: "RWA tickers", endpoint: "/rwas/{id}/tickers", path: `/rwas/${rwaId}/tickers`, params: { page: 1 }, assetClass: "equity", asset: rwaId, docTier: "All", doc: DOC("rwas-id-tickers"), assetSpecific: true });
    await S({ id: `rwa.market_chart.${rwaId}`, family: "rwa", capability: "RWA historical data", endpoint: "/rwas/{id}/market_chart", path: `/rwas/${rwaId}/market_chart`, params: { days: 30 }, assetClass: "equity", asset: rwaId, docTier: "All", doc: DOC("rwas-id-market-chart"), assetSpecific: true });
  }
  const issuers = await S({ id: "rwa.issuers_list", family: "rwa", capability: "RWA markets/issuers", endpoint: "/rwas/issuers/list", path: "/rwas/issuers/list", assetClass: "equity", docTier: "All", doc: DOC("rwas-issuers-list") });
  const il: any[] = Array.isArray(issuers) ? issuers : [];
  const issuerId: string | undefined = (il.find((i) => /xstock/i.test(`${i.id} ${i.name}`)) ?? il[0])?.id;
  if (issuerId) await S({ id: `rwa.issuer.${issuerId}`, family: "rwa", capability: "RWA markets/issuers", endpoint: "/rwas/issuers/{id}", path: `/rwas/issuers/${issuerId}`, assetClass: "equity", asset: issuerId, docTier: "All", doc: DOC("rwas-issuers-id"), assetSpecific: true });
  // --- WebSocket handshake (connect only), then usage after
  await wsHandshake();
  await new Promise((r) => setTimeout(r, 1500));
  const keyAfter = await call({ id: "usage.key.after", family: "usage", capability: "API usage and rate limits", endpoint: "/key", path: "/key", assetClass: "n/a", docTier: "Paid", doc: DOC("api-usage") });
  const pick = (k: any) => k && { plan: k.plan, rate_limit_request_per_minute: k.rate_limit_request_per_minute, monthly_call_credit: k.monthly_call_credit, current_total_monthly_calls: k.current_total_monthly_calls, current_remaining_monthly_calls: k.current_remaining_monthly_calls };
  const out = {
    tool: "scripts/coingecko-audit.ts", base: BASE, auth: "x-cg-pro-api-key header (value redacted)", startedAt: started, finishedAt: new Date().toISOString(),
    restCalls: calls, websocketConnections: 1, usageBefore: pick(keyBefore), usageAfter: pick(keyAfter),
    creditsUsedPerKeyEndpoint: keyBefore && keyAfter ? (keyAfter.current_total_monthly_calls ?? NaN) - (keyBefore.current_total_monthly_calls ?? NaN) : null,
    keyEndpointRaw: { before: keyBefore ? Object.keys(keyBefore) : null },
    records: recs,
  };
  const body = scrub(JSON.stringify(out, null, 2));
  if (body.includes(KEY)) throw new Error("redaction failed");
  writeFileSync(OUT, body + "\n");
  const tally: Record<string, number> = {};
  for (const r of recs) tally[r.classification] = (tally[r.classification] ?? 0) + 1;
  console.log(JSON.stringify({ restCalls: calls, tally, credits: out.creditsUsedPerKeyEndpoint, out: OUT }));
}
main().catch((e) => { console.error(scrub(String(e?.stack ?? e))); process.exit(1); });
