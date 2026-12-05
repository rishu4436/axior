import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { backtestFundingCarry, hlHistory, hyperliquidFundingHistory, HL_COIN } from "@axior/intelligence";
import { badRequest, fail } from "@/server/respond";

export const dynamic = "force-dynamic";
const num = (v: string | null, d: number, lo: number, hi: number) => { const n = v == null ? d : Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

/** Hyperliquid funding history (+ optional carry backtest). Free public API, fetched on demand; venue-specific, never mixed. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const asset = (q.get("asset") ?? "sol").toLowerCase();
  const coin = HL_COIN[asset];
  if (!coin) return badRequest(`No Hyperliquid perpetual mapped for '${asset}'. Supported: ${Object.keys(HL_COIN).join(", ")}`);
  const days = num(q.get("days"), 90, 1, 365);
  try {
    const pts = await hyperliquidFundingHistory(coin, Date.now() - days * 86400_000);
    const history = hlHistory(asset, coin, pts, new Date().toISOString());
    const backtest = q.get("backtest") === "1" ? backtestFundingCarry(coin, pts, {
      notionalUsd: num(q.get("notional"), 10_000, 100, 10_000_000), entryThresholdApr: num(q.get("entry"), 10, -100, 500), exitThresholdApr: num(q.get("exit"), 0, -100, 500),
      lookbackHours: Math.round(num(q.get("lookback"), 24, 1, 24 * 30)), feeBpsPerSide: num(q.get("fee"), 4.5, 0, 100),
    }) : null;
    if (backtest && backtest.equity.length > 1500) { const step = Math.ceil(backtest.equity.length / 1500); backtest.equity = backtest.equity.filter((_, i) => i % step === 0 || i === backtest.equity.length - 1); }
    return NextResponse.json({ ok: true, data: { venue: "hyperliquid", coin, days, history, backtest } }, { headers: { "cache-control": "public, s-maxage=300, stale-while-revalidate=600" } });
  } catch (e) { return fail(e); }
}
