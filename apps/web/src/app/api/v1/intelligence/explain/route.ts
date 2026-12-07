import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { TABS, type Tab } from "@/server/intel/research";
import { explainFindings } from "@/server/intel/explain";
import { badRequest, fail } from "@/server/respond";

export const dynamic = "force-dynamic";

// Best-effort per-instance limit so a configured server provider cannot be drained from one client.
const hits = new Map<string, number[]>();
function limited(ip: string, max = 10, windowMs = 60_000): boolean {
  const now = Date.now(); const h = (hits.get(ip) ?? []).filter((t) => now - t < windowMs);
  h.push(now); hits.set(ip, h); if (hits.size > 5000) hits.clear();
  return h.length > max;
}

/**
 * Optional AI explanation of AXIOR's own findings for one research tab (phase 5). Read-only.
 * User-provided credentials arrive in x-axior-ai-* headers, are used for this request only, and are never stored, logged or returned.
 */
export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (origin && origin !== req.nextUrl.origin) return NextResponse.json({ ok: false, error: { code: "FORBIDDEN", message: "cross-origin request" } }, { status: 403 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (limited(ip)) return NextResponse.json({ ok: false, error: { code: "RATE_LIMITED", message: "Too many explanation requests; try again in a minute." } }, { status: 429 });
  let body: { assetId?: unknown; tab?: unknown; question?: unknown };
  try { body = await req.json(); } catch { return badRequest("body must be JSON"); }
  const assetId = typeof body.assetId === "string" ? body.assetId : "";
  const tab = (typeof body.tab === "string" ? body.tab : "overview") as Tab;
  const question = typeof body.question === "string" && body.question.trim() ? body.question.trim() : "Summarize these findings and their caveats.";
  if (!/^[a-z0-9-]{1,40}$/.test(assetId)) return badRequest("invalid asset id");
  if (!(TABS as readonly string[]).includes(tab)) return badRequest(`tab must be one of ${TABS.join(", ")}`);
  if (question.length > 500) return badRequest("question must be at most 500 characters");
  const user = { apiKey: req.headers.get("x-axior-ai-key"), baseUrl: req.headers.get("x-axior-ai-base-url"), model: req.headers.get("x-axior-ai-model") };
  try {
    const r = await explainFindings(assetId, tab, question, user.apiKey ? user : null);
    return NextResponse.json({ ok: true, data: r }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 404 || status === 400) return NextResponse.json({ ok: false, error: { code: status === 404 ? "NOT_FOUND" : "BAD_REQUEST", message: (e as Error).message } }, { status });
    return fail(e);
  }
}
