import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { prepareLending, type LendingAction } from "@/server/lending";
import { badRequest } from "@/server/respond";

export const dynamic = "force-dynamic";
const ser = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));

/** prepare → inspect → simulate a Jupiter Lend Earn or Borrow operation. Signing happens in the wallet; mainnet is simulation-only. */
export async function POST(req: NextRequest) {
  let b: { target?: string; wallet?: string; action?: LendingAction };
  try {
    b = await req.json();
  } catch {
    return badRequest("invalid JSON");
  }
  const target = b.target === "fork" ? "fork" : "mainnet";
  if (!b.wallet || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(b.wallet)) return badRequest("wallet (base58 public key) is required");
  const a = b.action;
  if (!a || !["earn-deposit", "earn-withdraw", "borrow-operate"].includes((a as { kind?: string }).kind ?? "")) return badRequest("action.kind must be earn-deposit, earn-withdraw or borrow-operate");
  try {
    const p = await prepareLending({ target, wallet: b.wallet, action: a });
    return NextResponse.json({ ok: true, data: ser(p) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 403) return NextResponse.json({ ok: false, error: { code: "FORK_UNAVAILABLE", message: (e as Error).message } }, { status: 403 });
    if (status === 400 || /must be|Nothing to do|Unknown/.test((e as Error).message)) return badRequest((e as Error).message);
    return NextResponse.json({ ok: false, error: { code: "UPSTREAM", message: (e as Error).message } }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
