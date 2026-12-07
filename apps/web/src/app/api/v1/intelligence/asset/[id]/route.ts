import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { researchTab, TABS, type Tab } from "@/server/intel/research";
import { badRequest, fail } from "@/server/respond";

export const dynamic = "force-dynamic";

/** Asset research findings for one tab (loaded lazily per tab to keep credits asset-scoped). Read-only. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-z0-9-]{1,40}$/.test(id)) return badRequest("invalid asset id");
  const tab = (req.nextUrl.searchParams.get("tab") ?? "overview") as Tab;
  if (!(TABS as readonly string[]).includes(tab)) return badRequest(`tab must be one of ${TABS.join(", ")}`);
  try {
    const r = await researchTab(id, tab);
    return NextResponse.json({ ok: true, data: r }, { headers: { "cache-control": "private, max-age=30" } });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status) return NextResponse.json({ ok: false, error: { code: status === 404 ? "NOT_FOUND" : "BAD_REQUEST", message: (e as Error).message } }, { status });
    return fail(e);
  }
}
