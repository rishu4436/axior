import { Dec } from "@axior/financial-engine";
import type { Intent } from "./backtest";

export interface DemoOrderPlan { asset: string; side: "BUY" | "SELL"; quantity: string; estUsd: string }

/**
 * Translate a strategy's latest signal into demo-account spot orders at current marks. Pure planning:
 * the UI shows the plan and the user must confirm; nothing runs on a schedule (no autonomous execution).
 * `feeBps`/`slippageBps` reserve room so a BUY never exceeds demo cash.
 */
export function planDemoOrders(signal: Intent | null, holdings: Record<string, string>, cash: string, marks: Record<string, number | undefined>, feeBps: number, slippageBps: number): DemoOrderPlan[] {
  if (!signal) return [];
  const cashD = Dec.from(cash);
  const headroom = Dec.ONE.add(Dec.from(BigInt(feeBps + slippageBps)).div("10000"));
  const px = (a: string) => { const m = marks[a]; if (!m || !(m > 0)) throw new Error(`No current price for ${a}`); return Dec.fromNumberUnsafe(m); };
  const held = (a: string) => Dec.from(holdings[a] ?? "0");
  const buyUsd = (a: string, usd: Dec): DemoOrderPlan[] => {
    const spend = Dec.min(usd, cashD);
    const q = spend.div(px(a).mul(headroom), "FLOOR").round(6, "FLOOR");
    return q.isPositive() ? [{ asset: a, side: "BUY", quantity: q.toString(6), estUsd: q.mul(px(a)).toString(2) }] : [];
  };
  if (signal.kind === "exit") { const q = held(signal.asset).round(6, "FLOOR"); return q.isPositive() ? [{ asset: signal.asset, side: "SELL", quantity: q.toString(6), estUsd: q.mul(px(signal.asset)).toString(2) }] : []; }
  if (signal.kind === "buyUsd") return buyUsd(signal.asset, Dec.from(signal.usd));
  if (signal.kind === "enter") {
    if (held(signal.asset).isPositive()) return [];
    const eq = cashD.add(held(signal.asset).mul(px(signal.asset)));
    return buyUsd(signal.asset, eq.mul(Dec.fromNumberUnsafe(signal.fraction)));
  }
  // target weights over (cash + the strategy's assets); sells first so their proceeds can fund buys
  const assets = Object.keys(signal.weights);
  const eq = assets.reduce((v, a) => v.add(held(a).mul(px(a))), cashD);
  const out: DemoOrderPlan[] = [];
  let cashAfter = cashD;
  for (const a of assets) {
    const diff = held(a).mul(px(a)).sub(eq.mul(Dec.fromNumberUnsafe(signal.weights[a]!)));
    if (diff.isPositive()) { const q = Dec.min(diff.div(px(a), "FLOOR"), held(a)).round(6, "FLOOR"); if (q.isPositive()) { out.push({ asset: a, side: "SELL", quantity: q.toString(6), estUsd: q.mul(px(a)).toString(2) }); cashAfter = cashAfter.add(q.mul(px(a))); } }
  }
  for (const a of assets) {
    const diff = eq.mul(Dec.fromNumberUnsafe(signal.weights[a]!)).sub(held(a).mul(px(a)));
    if (diff.isPositive()) { const spend = Dec.min(diff, cashAfter); const q = spend.div(px(a).mul(headroom), "FLOOR").round(6, "FLOOR"); if (q.isPositive()) { out.push({ asset: a, side: "BUY", quantity: q.toString(6), estUsd: q.mul(px(a)).toString(2) }); cashAfter = cashAfter.sub(q.mul(px(a)).mul(headroom)); } }
  }
  return out;
}
