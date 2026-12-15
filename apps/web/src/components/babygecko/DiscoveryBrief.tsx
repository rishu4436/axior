"use client";

import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { create } from "zustand";
import { X } from "lucide-react";
import { useBabyGecko } from "@/store/babygecko";
import type { MarketRead } from "./market-read";
import { ProBrief } from "./ProBrief";
import { GeckoMark } from "./GeckoMark";

// Let the exact research page render its own analysis in the normal desktop dock/mobile sheet.
// No symbol lookup or second request for the selected pool.
const useSlot = create<{ node: HTMLDivElement | null }>(() => ({ node: null }));
function attach(node: HTMLDivElement | null) {
  useSlot.setState({ node });
}

export function DiscoverySlot() {
  return <div ref={attach} className="flex min-h-0 flex-1 flex-col" />;
}

export function DiscoveryBrief({
  symbol,
  coin,
  identity,
  read,
  children,
}: {
  symbol: string;
  coin: string | null;
  identity: string;
  read: MarketRead;
  children?: React.ReactNode;
}) {
  const slot = useSlot((s) => s.node);
  const router = useRouter();
  const [busy, start] = useTransition();
  const set = useBabyGecko((s) => s.set);
  return (
    <>
      <button
        type="button"
        className="inline-flex items-center gap-1.5 rounded-md border border-brand/40 bg-brand-soft px-2.5 py-1.5 text-xs font-medium text-brand-fg hover:bg-brand/20"
        data-testid="open-intelligence"
        onClick={() => set({ mode: "brief", tab: "brief" })}
      >
        <GeckoMark size={18} title="" />
        BabyGecko intelligence
      </button>
      {slot &&
        createPortal(
          <>
            <header className="gecko-header flex items-center gap-2 border-b border-line p-3">
              <GeckoMark size={36} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold" data-testid="babygecko-context">
                  BabyGecko · {symbol}
                </p>
                <p className="break-all text-[10px] text-fg-3">{identity}</p>
              </div>
              <button
                className="rounded p-2 hover:bg-hover"
                aria-label="Close BabyGecko"
                data-testid="babygecko-collapse"
                onClick={() => set({ mode: "mini" })}
              >
                <X size={16} />
              </button>
            </header>
            <div key={identity} className="min-h-0 flex-1 overflow-y-auto p-3">
              <ProBrief coin={coin} read={read} refresh={() => start(() => router.refresh())} busy={busy}>
                {children}
              </ProBrief>
              <p className="mt-3 text-[11px] text-fg-3">Read-only research · Powered by CoinGecko</p>
            </div>
          </>,
          slot,
        )}
    </>
  );
}
