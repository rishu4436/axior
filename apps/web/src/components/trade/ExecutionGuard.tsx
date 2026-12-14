"use client";
import { useLayoutEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { useApp } from "@/store/app";
import { api } from "@/lib/api";
import { assertSigningContext } from "@/lib/signing-context";

interface Targets {
  mainnet: {
    simulate: boolean; sign: boolean; reason: string; maxTxUsd: string; maxSlippageBps: number;
    perps: { open: boolean; close: boolean; reason: string; minCollateralUsd: number; maxCollateralUsd: string; maxLeverage: number };
  };
  fork: { available: boolean; reason: string; slot?: number };
}

export function useExecutionTargets() {
  return useQuery({
    queryKey: ["exec-targets"],
    queryFn: () => api<Targets>("/api/v1/execution/targets"),
    staleTime: 15_000, refetchInterval: 30_000, refetchOnWindowFocus: true,
  });
}

/** A pending wallet dialog must not outlive its order, account, page or Live session. */
export function useSigningGuard(requestKey: string | undefined) {
  const mode = useApp((s) => s.mode);
  const { publicKey, wallet, connected } = useWallet();
  const address = publicKey?.toBase58();
  const adapter = wallet?.adapter;
  const session = useMemo(() => ({ active: false }), [mode, connected, address, adapter, requestKey]);
  useLayoutEffect(() => {
    session.active = true;
    const cancel = () => { session.active = false; };
    const unsubscribe = useApp.subscribe((s) => { if (s.mode !== "live") cancel(); });
    window.addEventListener("pagehide", cancel);
    return () => { cancel(); unsubscribe(); window.removeEventListener("pagehide", cancel); };
  }, [session]);

  return (preparedWallet: string, expiresAt?: number) => assertSigningContext({
    mode: useApp.getState().mode,
    current: session.active && connected && address === preparedWallet,
    connectedWallet: adapter?.connected ? adapter.publicKey?.toBase58() : undefined,
    preparedWallet, expiresAt,
  });
}

export function SwitchToLive() {
  const setMode = useApp((s) => s.setMode);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-raised p-2.5 text-[12px]" data-testid="demo-execution-guard">
      <span className="min-w-40 flex-1 text-fg-2">Demo uses virtual funds. Live can move real funds with your wallet approval.</span>
      <button type="button" className="rounded-md border border-brand/50 px-2.5 py-1.5 font-medium text-brand-fg hover:bg-brand-soft" onClick={() => setMode("live")}>Switch to Live</button>
    </div>
  );
}
