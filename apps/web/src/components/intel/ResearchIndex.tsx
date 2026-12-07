import Link from "next/link";
import { verifiedAssets } from "@axior/asset-registry";
import { categoryOf } from "@axior/intelligence";
import { Panel } from "@/components/ui";

const GROUPS = [["crypto", "Crypto"], ["tokenized_equity", "Tokenized equities"], ["stablecoin", "Stablecoins"]] as const;

/** Entry point into the Asset Research Workspace for every verified registry asset. */
export function ResearchIndex() {
  const assets = verifiedAssets();
  return (
    <Panel title="Asset research">
      <div className="space-y-2 p-3">
        {GROUPS.map(([k, label]) => (
          <div key={k} className="flex flex-wrap items-center gap-1.5">
            <span className="w-32 shrink-0 text-[11px] text-fg-3">{label}</span>
            {assets.filter((a) => categoryOf(a) === k).map((a) => (
              <Link key={a.id} href={`/intelligence/asset/${a.id}`} className="rounded-md border border-line px-2 py-1 text-[12px] text-fg-2 hover:border-brand hover:text-fg">{a.symbol}</Link>
            ))}
          </div>
        ))}
        <p className="text-[11px] text-fg-3">Fundamentals, technicals, on-chain flow, holders and smart money, derivatives, token security and venues. Every finding shows its source, timestamp and method.</p>
      </div>
    </Panel>
  );
}
