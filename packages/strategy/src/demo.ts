import { Dec, affordableSpotQuantity, simulatedFillPrice, simulatedSpotAmounts } from "@axior/financial-engine";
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
  const px = (a: string) => { const m = marks[a]; if (!m || !(m > 0)) throw new Error(`No current price for ${a}`); return Dec.fromNumberUnsafe(m); };
  const held = (a: string) => Dec.from(holdings[a] ?? "0");
  const out: DemoOrderPlan[] = [];
  let cashAfter = cashD;
  const plan = (asset: string, side: "BUY" | "SELL", amount: Dec) => {
    const mark = px(asset);
    const fillPrice = simulatedFillPrice(side, mark, slippageBps);
    const qty = side === "BUY"
      ? affordableSpotQuantity(Dec.min(amount, cashAfter), fillPrice, feeBps, 6)
      : Dec.min(amount, held(asset)).round(6, "FLOOR");
    if (!qty.isPositive()) return;
    const { gross, fee } = simulatedSpotAmounts(qty, fillPrice, feeBps);
    cashAfter = side === "BUY" ? cashAfter.sub(gross).sub(fee) : cashAfter.add(gross).sub(fee);
    out.push({ asset, side, quantity: qty.toString(6), estUsd: qty.mul(mark).toString(2) });
  };
  if (signal.kind === "exit") {
    if (held(signal.asset).isPositive()) plan(signal.asset, "SELL", held(signal.asset));
  } else if (signal.kind === "buyUsd") {
    plan(signal.asset, "BUY", Dec.from(signal.usd));
  } else if (signal.kind === "enter") {
    if (!held(signal.asset).isPositive()) plan(signal.asset, "BUY", cashD.mul(Dec.fromNumberUnsafe(signal.fraction)));
  } else {
    // Targets use pre-trade equity. Only net sale proceeds can fund the subsequent buys.
    const assets = Object.keys(signal.weights);
    const eq = assets.reduce((v, a) => v.add(held(a).mul(px(a))), cashD);
    const diffs = assets.map((a) => ({ a, diff: eq.mul(Dec.fromNumberUnsafe(signal.weights[a]!)).sub(held(a).mul(px(a))) }));
    for (const { a, diff } of diffs) if (diff.isNegative()) plan(a, "SELL", diff.neg().div(px(a), "FLOOR"));
    for (const { a, diff } of diffs) if (diff.isPositive()) plan(a, "BUY", diff);
  }
  return out;
}
