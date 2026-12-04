"use client";
import { useQuery } from "@tanstack/react-query";
import { Bell, Search } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import Link from "next/link";
import { api } from "@/lib/api";
import { useApp } from "@/store/app";
import { WalletButton } from "./WalletButton";
import { AxiorMark } from "./Brand";

interface Health {
  coingecko: { ok: boolean; plan: string; latencyMs: number; restricted: string[] };
  solanaRpc: { ok?: boolean; publicEndpoint: boolean; latencyMs?: number; error?: string };
  broadcast: { enabled: boolean; reason: string };
}

function NetworkIndicator() {
  const { data, isError } = useQuery({ queryKey: ["health"], queryFn: async () => (await fetch("/api/v1/health").then((r) => r.json())).data as Health, refetchInterval: 60_000 });
  const rpcOk = data?.solanaRpc.ok;
  const tone = isError || rpcOk === false ? "bg-neg" : rpcOk ? "bg-pos" : "bg-fg-3";
  const label = !data ? "Checking network…" : rpcOk ? `Solana mainnet-beta · RPC ${data.solanaRpc.latencyMs ?? "?"}ms${data.solanaRpc.publicEndpoint ? " (public endpoint)" : ""}` : `Solana RPC unreachable: ${data.solanaRpc.error ?? "unknown"}`;
  return (
    <Link href="/status" title={label} className="hidden items-center gap-2 rounded-md border border-line px-2.5 py-1 text-[12px] text-fg-2 hover:bg-hover md:flex">
      <span className={`h-2 w-2 rounded-full ${tone} ${rpcOk ? "live-dot" : ""}`} aria-hidden />
      <span>Mainnet</span>
      <span className="sr-only">{label}</span>
    </Link>
  );
}

function ModeSwitch() {
  const mode = useApp((s) => s.mode);
  const setMode = useApp((s) => s.setMode);
  return (
    <div role="radiogroup" aria-label="Trading mode" className="inline-flex rounded-md border border-line bg-bg p-0.5" title="Live mode prepares and simulates real mainnet transactions; broadcasting is disabled server-side.">
      {(["demo", "live"] as const).map((m) => (
        <button
          key={m}
          role="radio"
          aria-checked={mode === m}
          onClick={() => setMode(m)}
          className={`rounded-[5px] px-2.5 py-1 text-[12px] font-medium transition-colors ${mode === m ? (m === "demo" ? "bg-mint-soft text-mint" : "bg-brand-soft text-brand-fg") : "text-fg-3 hover:text-fg-2"}`}
        >
          {m === "demo" ? "Demo" : "Live"}
        </button>
      ))}
    </div>
  );
}

function Notifications() {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button className="rounded-md p-2 text-fg-3 hover:bg-hover hover:text-fg" aria-label="Notifications">
          <Bell size={17} strokeWidth={1.75} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 w-72 rounded-lg border border-line bg-surface p-3 text-[12px] shadow-[var(--shadow)]">
          <p className="font-medium text-fg">No notifications</p>
          <p className="mt-1 text-fg-3">Position-protection alerts (liquidation proximity, funding spikes, oracle staleness) are on the roadmap and not active yet. Nothing here is monitoring your positions.</p>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function TopBar() {
  const setPaletteOpen = useApp((s) => s.setPaletteOpen);
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-surface px-3 lg:px-4">
      <Link href="/trade/sol" className="mr-1 lg:hidden" aria-label="AXIOR home">
        <AxiorMark size={20} />
      </Link>
      <button
        onClick={() => setPaletteOpen(true)}
        className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-line bg-bg px-2.5 text-left text-[12px] text-fg-3 hover:border-line-strong md:max-w-[360px]"
        aria-label="Search markets and commands"
        aria-keyshortcuts="Control+K Meta+K"
      >
        <Search size={14} aria-hidden />
        <span className="truncate">Search markets, assets, commands</span>
        <kbd className="ml-auto hidden rounded border border-line px-1.5 text-[10px] text-fg-3 sm:inline">⌘K</kbd>
      </button>
      <div className="ml-auto flex items-center gap-1.5">
        <NetworkIndicator />
        <ModeSwitch />
        <Notifications />
        <WalletButton />
      </div>
    </header>
  );
}
