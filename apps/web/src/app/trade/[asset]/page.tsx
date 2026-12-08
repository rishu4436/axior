import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { TRADABLE } from "@/lib/assets";
import { TradeTerminal } from "@/components/trade/TradeTerminal";

export async function generateMetadata({ params }: { params: Promise<{ asset: string }> }): Promise<Metadata> {
  const { asset } = await params;
  const a = TRADABLE.find((x) => x.id === asset);
  return { title: a ? `${a.symbol}/USDC` : "Trade" };
}

export function generateStaticParams() {
  return TRADABLE.map((a) => ({ asset: a.id }));
}

export default async function Page({ params }: { params: Promise<{ asset: string }> }) {
  const { asset } = await params;
  if (!TRADABLE.some((a) => a.id === asset)) notFound();
  // Keyed by asset: switching pairs never carries amounts, slippage consent or old quotes across markets.
  return <TradeTerminal key={asset} assetId={asset} />;
}
