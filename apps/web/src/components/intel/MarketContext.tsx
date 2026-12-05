"use client";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ErrorNote, Panel } from "@/components/ui";
import { FindingCard } from "./FindingCard";
import type { Finding } from "./types";

/** Narratives and context (owner brief Phase 3): breadth, sentiment history, sector rotation, trending, on-chain categories, movers. */
export function MarketContext() {
  const q = useQuery({ queryKey: ["intel-context"], queryFn: () => api<{ findings: Finding[]; generatedAt: string }>("/api/v1/intelligence/context"), staleTime: 5 * 60_000, refetchInterval: 10 * 60_000 });
  if (q.isLoading) return <Panel title="Market context"><p className="p-3 text-[12px] text-fg-3">Loading market context…</p></Panel>;
  if (q.error) return <ErrorNote error={q.error} />;
  const f = q.data!.data.findings;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2" data-testid="market-context">
      {f.map((x) => <div key={x.id} className={`min-w-0 ${x.table && x.table.rows.length > 6 ? "lg:col-span-1" : ""}`}><FindingCard f={x} defaultRows={8} /></div>)}
    </div>
  );
}
