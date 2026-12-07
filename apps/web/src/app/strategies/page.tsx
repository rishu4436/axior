import { Suspense } from "react";
import { StrategyLab } from "@/components/strategy/StrategyLab";
import { FundingBacktest } from "@/components/strategy/FundingBacktest";
export const metadata = { title: "Strategies" };
export default function Page() {
  return (
    <div className="space-y-3 p-3 lg:p-4">
      <div>
        <h1 className="text-[15px] font-semibold">Strategy Lab</h1>
        <p className="text-[12px] text-fg-3">Build rules, backtest on CoinGecko daily history after fees and slippage, replay every fill, then run the latest signal on your demo account.</p>
      </div>
      <StrategyLab />
      <Suspense fallback={null}><FundingBacktest /></Suspense>
    </div>
  );
}
