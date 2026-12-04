import { RoadmapPage } from "@/components/RoadmapPage";
export const metadata = { title: "Earn & Borrow" };
export default function Page() {
  return (
    <RoadmapPage
      title="Earn & Borrow"
      summary="Supply, borrow and leveraged spot through protocol-native lending markets (Jupiter Lend, Kamino and others after verification). Not yet integrated — nothing on this page executes."
      items={[
        { name: "Jupiter Lend markets (rates, utilisation)", status: "NOT_IMPLEMENTED", note: "Documented via @jup-ag/lend-read SDK; integration planned for Phase F." },
        { name: "Kamino lending", status: "NOT_IMPLEMENTED", note: "Requires program/SDK verification before integration." },
        { name: "Supply / withdraw / borrow / repay", status: "NOT_IMPLEMENTED", note: "Will use protocol-native instructions, inspected and simulated like swaps." },
        { name: "Leveraged spot (Multiply)", status: "NOT_IMPLEMENTED", note: "Jupiter Lend flashloan + swap composition documented; not built." },
        { name: "Health factor & net financing math", status: "IMPLEMENTED_UNVERIFIED", note: "Formulas implemented and unit-tested in @axior/financial-engine; no live protocol data yet." },
        { name: "RWA collateral markets", status: "NOT_IMPLEMENTED", note: "Only enabled when an eligible market exists." },
      ]}
    />
  );
}
