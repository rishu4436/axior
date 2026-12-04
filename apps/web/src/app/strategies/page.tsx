import { RoadmapPage } from "@/components/RoadmapPage";
export const metadata = { title: "Strategies" };
export default function Page() {
  return (
    <RoadmapPage
      title="Strategy Laboratory"
      summary="Rule builder, backtesting on CoinGecko history, replay and paper deployment. Backtests will always be labeled in-sample/out-of-sample; no strategy is described as profitable from an in-sample result."
      items={[
        { name: "Technical indicators (SMA, EMA, RSI, MACD, Bollinger, ATR, VWAP, HV)", status: "IMPLEMENTED_UNVERIFIED", note: "Implemented and unit-tested; used by the trading chart." },
        { name: "Strategy builder", status: "NOT_IMPLEMENTED", note: "Phase H." },
        { name: "Backtesting engine", status: "NOT_IMPLEMENTED", note: "Will account for fees, slippage, delay, missing data and look-ahead bias." },
        { name: "Funding arbitrage analysis", status: "NOT_IMPLEMENTED", note: "Requires funding interval data per venue." },
        { name: "Automated execution", status: "NOT_IMPLEMENTED", note: "Disabled by policy until scoped permissions are security-reviewed." },
      ]}
    />
  );
}
