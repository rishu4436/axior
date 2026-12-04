import { RoadmapPage } from "@/components/RoadmapPage";
export const metadata = { title: "Intelligence" };
export default function Page() {
  return (
    <RoadmapPage
      title="AXIOR Intelligence"
      summary="Deterministic engines compute every number; AI may only explain them. Contextual insights will be driven by assets you hold, watch or search — not random recommendations."
      items={[
        { name: "True Cost Engine (spot)", status: "IMPLEMENTED_UNVERIFIED", note: "Cost breakdown math is unit-tested and shown in the Live order panel from real Jupiter quotes; not yet reconciled against executed trades." },
        { name: "RWA premium/discount engine", status: "IMPLEMENTED_UNVERIFIED", note: "Formula with timestamp/underlying/currency guards is tested; needs an independent reference-price feed." },
        { name: "Position refinancing check", status: "READ_ONLY", note: "Spec §16 benefit over live spot / Jupiter Lend / Jupiter Perps costs (Funding, Portfolio, terminal). Estimate only, never auto-migrates." },
        { name: "Execution-quality receipts", status: "NOT_IMPLEMENTED", note: "Requires real settled trades." },
        { name: "AI explanations", status: "NOT_IMPLEMENTED", note: "Will never invent prices, levels or instructions." },
      ]}
    />
  );
}
