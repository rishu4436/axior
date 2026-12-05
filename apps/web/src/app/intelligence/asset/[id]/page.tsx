import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { verifiedAssets } from "@axior/asset-registry";
import { categoryOf, tabsFor } from "@axior/intelligence";
import { AssetResearch } from "@/components/intel/AssetResearch";

export function generateStaticParams() { return verifiedAssets().map((a) => ({ id: a.id })); }
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const a = verifiedAssets().find((x) => x.id === id);
  return { title: a ? `${a.symbol} research` : "Research" };
}
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = verifiedAssets().find((x) => x.id === id);
  if (!a) notFound();
  return <AssetResearch asset={a} category={categoryOf(a)} tabs={tabsFor(a)} />;
}
