import type { NextRequest } from "next/server";
import { byMint } from "@axior/asset-registry";
import { megafilterParams, scout, scoutRow, VOLUME_TREND_DEFINITION, type ScoutCriteria, type ScoutFilter, type ScoutMetric } from "@axior/intelligence";
import { ctx } from "@/server/context";
import { badRequest, fail, ok } from "@/server/respond";

export const dynamic = "force-dynamic";

const KEYS: Record<string, ScoutMetric> = { liq: "liquidity", vol: "volume24h", fdv: "fdv", mcap: "marketCap", chg: "change24h" };
const PAGES = 3; // Megafilter returns 20 pools per page; 3 pages bound the fan-out (≤ 3 calls per distinct query per 2-minute cache window).

/**
 * Market Scout (read-only, foreground): CoinGecko Megafilter over Solana pools with the supported filters server-side, sorted by 24h volume,
 * then a bounded post-filter for predicates Megafilter lacks (market cap, volume trend). Paid CoinGecko plans only.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const filters: ScoutFilter[] = [];
  for (const [k, metric] of Object.entries(KEYS)) for (const side of ["min", "max"] as const) {
    const raw = sp.get(`${k}_${side}`);
    if (raw == null) continue;
    const v = Number(raw);
    if (!Number.isFinite(v) || (metric !== "change24h" && v < 0) || Math.abs(v) > 1e15) return badRequest(`${k}_${side} must be a number`);
    filters.push({ metric, op: side === "min" ? "gt" : "lt", value: v });
  }
  const trend = sp.get("trend");
  if (trend != null && trend !== "up" && trend !== "down") return badRequest("trend must be up or down");
  const criteria: ScoutCriteria = { filters, ...(trend ? { volumeTrend: trend } : {}) };
  const c = ctx();
  const scope = `CoinGecko Megafilter, Solana pools sorted by 24h volume, first ${PAGES * 20}`;
  if (c.flags.coingeckoPlan === "keyless") {
    return ok({ available: false, rows: [], evaluated: 0, unknownExcluded: {}, duplicatesMerged: 0, scope, volumeTrendDefinition: VOLUME_TREND_DEFINITION, serverSide: [] as string[] },
      { source: "coingecko:/onchain/pools/megafilter", fetchedAt: Date.now(), cacheStatus: "MISS", plan: "keyless", freshnessPolicy: "n/a", notes: ["Megafilter needs a CoinGecko paid key (keyless returns 401). Nothing was scanned."] });
  }
  try {
    const params = megafilterParams(criteria);
    const envs = await Promise.all(Array.from({ length: PAGES }, (_, i) => c.cg.onchainMegafilter({ ...params, networks: "solana", include: "base_token,quote_token,dex", sort: "h24_volume_usd_desc", page: i + 1 })));
    const syms = new Map<string, string>(), dexes = new Map<string, string>();
    for (const e of envs) for (const inc of (e.data.included ?? []) as { id: string; type: string; attributes: { symbol?: string; name?: string } }[]) {
      if (inc.type === "token" && inc.attributes.symbol) syms.set(inc.id, inc.attributes.symbol);
      if (inc.type === "dex" && inc.attributes.name) dexes.set(inc.id, inc.attributes.name);
    }
    const now = Date.now();
    const seen = new Set<string>();
    const rows = envs.flatMap((e) => e.data.data).filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true))).map((p) => scoutRow(p, syms, dexes, now));
    const r = scout(rows, criteria);
    const out = r.rows.slice(0, 25).map((x) => { const reg = byMint(x.baseMint); return { ...x, registryId: reg?.verification === "VERIFIED" ? reg.id : null }; });
    const fetchedAt = Math.min(...envs.map((e) => e.fetchedAt));
    return ok({ available: true, rows: out, evaluated: r.evaluated, unknownExcluded: r.unknownExcluded, duplicatesMerged: r.duplicatesMerged, scope, volumeTrendDefinition: VOLUME_TREND_DEFINITION, serverSide: Object.keys(params) },
      { source: "coingecko:/onchain/pools/megafilter", fetchedAt, cacheStatus: envs.map((e) => e.cacheStatus).join("/"), plan: envs[0]!.plan, freshnessPolicy: "Megafilter cached 2 min", notes: ["A match is a filter result, not a recommendation or a safety rating."] }, { sMaxAge: 120 });
  } catch (e) {
    return fail(e);
  }
}
