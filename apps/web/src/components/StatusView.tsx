"use client";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, XCircle, Lock } from "lucide-react";
import { CAPABILITIES } from "@/lib/capabilities";
import { Panel, StatusBadge } from "@/components/ui";
import { ago } from "@/lib/format";

interface Health {
  flags: { appEnv: string; coingeckoPlan: string; jupiterKeyConfigured: boolean; customRpcConfigured: boolean; broadcastEnabled: boolean; livePerpsEnabled: boolean };
  coingecko: { ok: boolean; latencyMs: number; plan: string; restricted: string[]; error?: string };
  solanaRpc: { ok?: boolean; latencyMs?: number; publicEndpoint: boolean; error?: string; at?: number };
  broadcast: { enabled: boolean; reason: string; maxTxUsd?: string };
  checkedAt: number;
}
interface Usage { coingecko: { requests: number; cacheHits: number; errors: number; rateLimited: number; windowCount: number; restrictedEndpoints: string[]; [k: string]: unknown } }

const Dot = ({ ok }: { ok: boolean | undefined }) => (ok ? <CheckCircle2 size={14} className="text-pos" /> : <XCircle size={14} className="text-neg" />);

export function StatusView() {
  const h = useQuery({ queryKey: ["health"], queryFn: async () => (await (await fetch("/api/v1/health")).json()).data as Health, refetchInterval: 30_000 });
  const u = useQuery({ queryKey: ["usage"], queryFn: async () => (await (await fetch("/api/v1/usage")).json()).data as Usage, refetchInterval: 15_000 });
  const d = h.data;
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-3 lg:p-6">
      <div><h1 className="text-[16px] font-semibold">System status</h1><p className="text-[12px] text-fg-3">Live provider health, data-plan usage and the honest capability matrix for this build.</p></div>
      <div className="grid gap-3 md:grid-cols-3">
        <Panel title={<span className="flex items-center gap-1.5"><Dot ok={d?.coingecko.ok} />CoinGecko</span>}>
          <div className="space-y-1 p-3 text-[12px]">
            <div className="flex justify-between"><span className="text-fg-3">Plan</span><span className="capitalize">{d?.coingecko.plan ?? "—"}</span></div>
            <div className="flex justify-between"><span className="text-fg-3">Ping latency</span><span className="num">{d ? `${d.coingecko.latencyMs} ms` : "—"}</span></div>
            <div className="flex justify-between"><span className="text-fg-3">Requests (since start)</span><span className="num">{u.data?.coingecko.requests ?? "—"}</span></div>
            <div className="flex justify-between"><span className="text-fg-3">Cache hits</span><span className="num">{u.data?.coingecko.cacheHits ?? "—"}</span></div>
            <div className="flex justify-between"><span className="text-fg-3">Calls in last minute</span><span className="num">{u.data?.coingecko.windowCount ?? "—"}</span></div>
            <div className="flex justify-between"><span className="text-fg-3">Plan-restricted now</span><span className="num text-right">{d?.coingecko.restricted.length ? d.coingecko.restricted.join(", ") : "None observed"}</span></div>
            {d?.coingecko.error && <p className="text-neg">{d.coingecko.error}</p>}
          </div>
        </Panel>
        <Panel title={<span className="flex items-center gap-1.5"><Dot ok={d?.solanaRpc.ok} />Solana RPC</span>}>
          <div className="space-y-1 p-3 text-[12px]">
            <div className="flex justify-between"><span className="text-fg-3">Cluster</span><span>mainnet-beta (genesis checked)</span></div>
            <div className="flex justify-between"><span className="text-fg-3">Endpoint</span><span>{d ? (d.solanaRpc.publicEndpoint ? "Public (rate-limited)" : "Custom") : "—"}</span></div>
            <div className="flex justify-between"><span className="text-fg-3">Latency</span><span className="num">{d?.solanaRpc.latencyMs != null ? `${d.solanaRpc.latencyMs} ms` : "—"}</span></div>
            <div className="flex justify-between"><span className="text-fg-3">Checked</span><span>{ago(d?.solanaRpc.at)}</span></div>
            {d?.solanaRpc.error && <p className="text-neg">{d.solanaRpc.error}</p>}
          </div>
        </Panel>
        <Panel title={<span className="flex items-center gap-1.5"><Lock size={14} className="text-warn" />Execution safety</span>}>
          <div className="space-y-1 p-3 text-[12px]">
            <div className="flex justify-between"><span className="text-fg-3">Mainnet broadcast</span>{d?.broadcast.enabled ? <span className="text-pos" data-testid="status-broadcast">Enabled · user-signed only</span> : <span className="text-warn" data-testid="status-broadcast">Disabled</span>}</div>
            {d?.broadcast.enabled && <div className="flex justify-between gap-3"><span className="text-fg-3">User-signed</span><span className="text-right">Jupiter spot and Lend</span></div>}
            {d && <div className="flex justify-between gap-3"><span className="text-fg-3">Jupiter Perps (beta)</span><span data-testid="status-perps">{!d.broadcast.enabled ? "Simulation only" : d.flags.livePerpsEnabled ? "Open and close" : "Close only"}</span></div>}
            {d?.broadcast.enabled && d.broadcast.maxTxUsd && <>
              <div className="flex justify-between"><span className="text-fg-3">Spot and lending limit</span><span>${d.broadcast.maxTxUsd} per transaction</span></div>
              {d.flags.livePerpsEnabled && <><div className="flex justify-between"><span className="text-fg-3">Perps collateral limit</span><span>${d.broadcast.maxTxUsd} per increase</span></div>
              <p className="text-warn">At 20× leverage this collateral represents up to ${(Number(d.broadcast.maxTxUsd) * 20).toLocaleString()} of gross exposure before fees.</p></>}
            </>}
            <p className="text-fg-3">Kamino is read-only. Automated trading is disabled.</p>
            <div className="flex justify-between"><span className="text-fg-3">Jupiter API key</span><span>{d ? (d.flags.jupiterKeyConfigured ? "Configured" : "Keyless (0.5 RPS)") : "—"}</span></div>
            <div className="flex justify-between"><span className="text-fg-3">Environment</span><span>{d?.flags.appEnv ?? "—"}</span></div>
            <div className="flex justify-between"><span className="text-fg-3">Deployed commit</span><a className="num text-brand-fg" data-testid="status-build-sha" href={`https://github.com/rishu4436/axior/commit/${process.env.NEXT_PUBLIC_BUILD_SHA}`} target="_blank" rel="noreferrer">{(process.env.NEXT_PUBLIC_BUILD_SHA ?? "unknown").slice(0, 7)}</a></div>
            <p className="pt-1 text-[11px] text-fg-3">{d?.broadcast.reason}</p>
          </div>
        </Panel>
      </div>
      <Panel title="Capability matrix">
        <table className="w-full text-[12px]">
          <thead className="text-fg-3"><tr className="border-b border-line"><th className="px-3 py-2 text-left font-medium">Area</th><th className="px-3 py-2 text-left font-medium">Capability</th><th className="px-3 py-2 text-left font-medium">Status</th><th className="hidden px-3 py-2 text-left font-medium md:table-cell">Evidence</th></tr></thead>
          <tbody>{CAPABILITIES.map((c) => <tr key={c.name} className="border-b border-line/70 last:border-0"><td className="px-3 py-2 text-fg-3">{c.area}</td><td className="px-3 py-2">{c.name}</td><td className="px-3 py-2"><StatusBadge status={c.status} /></td><td className="hidden px-3 py-2 text-fg-3 md:table-cell">{c.evidence}</td></tr>)}</tbody>
        </table>
      </Panel>
    </div>
  );
}
