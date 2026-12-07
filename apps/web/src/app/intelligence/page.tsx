import { RoadmapPage } from "@/components/RoadmapPage";
import { ProtectionCenter } from "@/components/alerts/ProtectionCenter";
import { ResearchIndex } from "@/components/intel/ResearchIndex";
import { MarketRadar } from "@/components/intel/MarketRadar";
import { MarketContext } from "@/components/intel/MarketContext";
export const metadata = { title: "Intelligence" };
export default function Page() {
  return (
    <div>
      <div className="mx-auto max-w-6xl space-y-3 p-4 lg:p-6">
        <ResearchIndex />
        <MarketRadar />
        <ProtectionCenter />
        <h2 className="pt-2 text-[13px] font-semibold text-fg">Market context</h2>
        <MarketContext />
      </div>
      <RoadmapPage
        title="AXIOR Intelligence"
        summary="Deterministic engines compute every number; AI may only explain them. Insights follow the assets you hold, watch or open, not random recommendations."
        items={[
          { name: "Position protection and alerts", status: "VERIFIED_PAPER", note: "Deterministic monitors (liquidation distance and health, borrow cost, financing changes, collateral drop, RWA controls, corporate actions, reference, market hours, stale data) over demo positions, loans and in-scope assets. Unit- and browser-tested. Never trades." },
          { name: "True Cost Engine V2 (spot / Jupiter Lend / Jupiter Perps)", status: "READ_ONLY", note: "Live inputs; 1/7/30/90-day projections; estimates kept separate from actuals (Funding, Portfolio, terminal)." },
          { name: "RWA premium/discount engine", status: "READ_ONLY", note: "Live Hermes equity quotes for TSLAx and QQQx; premium withheld outside US regular hours (MARKET_CLOSED). Other registry xStocks stay blocked: the current key is not entitled to those equity feeds." },
          { name: "Position refinancing check", status: "READ_ONLY", note: "Spec §16 benefit over live spot / Jupiter Lend / Jupiter Perps costs. Estimate only, never auto-migrates." },
          { name: "Execution-quality receipts", status: "VERIFIED_FORK", note: "Quoted vs actual vs minimum out reconciled for fork swaps; no mainnet settlement." },
          { name: "Asset Research Workspace", status: "READ_ONLY", note: "Category-aware tabs (fundamentals, technicals, on-chain flow, holders & smart money, derivatives, token security, venues) with source, timestamp, method and availability on every finding." },
          { name: "Hyperliquid funding history + carry backtest", status: "VERIFIED_PAPER", note: "Hourly settled funding from Hyperliquid's public info API; venue-specific annualization; no look-ahead backtest in Strategy Lab." },
          { name: "Market Radar", status: "READ_ONLY", note: "Configurable scanners (volume, price σ, liquidity, holders, flow, OI, funding divergence and regime, stablecoin peg, RWA token divergence, financing cost) against asset baselines; never claims manipulation or opportunity." },
          { name: "Narratives and context", status: "READ_ONLY", note: "Fear & Greed history, sector rotation, trending, on-chain categories, movers; asset news and attributed CoinGecko Insights in the research workspace." },
          { name: "Wallet intelligence and pre-trade check", status: "READ_ONLY", note: "On request: wallet composition, concentration and exposure (Portfolio); optional pre-trade liquidity, impact and reference check under the order panel. Advisory only." },
          { name: "AI explanations", status: "IMPLEMENTED_UNVERIFIED", note: "Optional and off by default. Add your own OpenAI-compatible key in Settings. Answers cite findings, and any answer containing a number AXIOR did not compute is withheld. No server provider is configured." },
        ]}
      />
    </div>
  );
}
