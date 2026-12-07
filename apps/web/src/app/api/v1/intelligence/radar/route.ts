import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { RADAR_RULES, type RadarConfig, type RadarRuleId } from "@axior/intelligence";
import { runRadar } from "@/server/intel/market";
import { fail } from "@/server/respond";

export const dynamic = "force-dynamic";

/** Market Radar. Query: scope=sol,bonk (held/watched/investigated, max 8); off=rule1,rule2; t.<rule>=threshold. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const scope = (q.get("scope") ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z0-9-]{1,40}$/.test(s));
  const off = new Set((q.get("off") ?? "").split(","));
  const cfg: RadarConfig = {};
  for (const r of RADAR_RULES) { const t = Number(q.get(`t.${r.id}`)); cfg[r.id as RadarRuleId] = { enabled: !off.has(r.id), ...(Number.isFinite(t) && q.has(`t.${r.id}`) ? { threshold: t } : {}) }; }
  try {
    const r = await runRadar(scope, cfg);
    return NextResponse.json({ ok: true, data: { ...r, rules: RADAR_RULES } }, { headers: { "cache-control": "private, max-age=60" } });
  } catch (e) { return fail(e); }
}
