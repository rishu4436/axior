"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { api } from "@/lib/api";
import { Badge, ErrorNote, Panel } from "@/components/ui";
import { FindingCard } from "./FindingCard";
import type { Finding } from "./types";

const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Portfolio intelligence (owner brief Phase 4): read-only analysis of the connected wallet or of any public Solana address.
 * Runs only when asked: no background polling of wallet endpoints.
 */
export function PortfolioIntel() {
  const { publicKey } = useWallet();
  const connected = publicKey?.toBase58() ?? "";
  const [input, setInput] = useState("");
  const [address, setAddress] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["intel-portfolio", address],
    queryFn: () => api<{ address: string; findings: Finding[]; generatedAt: string }>(`/api/v1/intelligence/portfolio?address=${address}`),
    enabled: !!address, staleTime: 60_000,
  });
  const candidate = input.trim() || connected;
  const valid = ADDR.test(candidate);
  return (
    <Panel title={<span className="flex items-center gap-2">Wallet intelligence <Badge tone="brand">Read-only</Badge></span>}>
      <div className="space-y-3 p-3" data-testid="portfolio-intel">
        <p className="text-[11px] text-fg-3">Composition and concentration from Solana RPC balances valued at CoinGecko prices. With a CoinGecko Analyst key, CoinGecko-computed DEX P&amp;L and recent trades are added. No transaction is built, signed or sent.</p>
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (valid) setAddress(candidate); }}>
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={connected ? `Connected: ${connected.slice(0, 4)}…${connected.slice(-4)} (or paste any public address)` : "Paste a public Solana address"}
            aria-label="Solana address to analyze" data-testid="portfolio-intel-address" className="num min-w-0 flex-1 rounded-md border border-line bg-raised px-2 py-1.5 text-[12px]" />
          <button type="submit" disabled={!valid} data-testid="portfolio-intel-run" className="rounded-md bg-brand px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-40">Analyze</button>
        </form>
        {!address && <p className="text-[12px] text-fg-3">{connected ? "Analyze your connected wallet or any public address." : "Connect a wallet or paste a public address. Nothing loads until you ask."}</p>}
        {q.isLoading && <p className="text-[12px] text-fg-3">Reading balances and wallet history…</p>}
        {q.error && <ErrorNote error={q.error} />}
        {q.data && (
          <div className="grid min-w-0 grid-cols-1 gap-3">
            {q.data.data.findings.map((f) => <div key={f.id} className="min-w-0"><FindingCard f={f} defaultRows={10} /></div>)}
          </div>
        )}
      </div>
    </Panel>
  );
}
