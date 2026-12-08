"use client";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Wallet as WalletIcon, LogOut, Copy } from "lucide-react";
import { useEffect, useRef } from "react";
import { shortAddr } from "@/lib/format";
import { AxiorMark } from "./Brand";
import { useWorkspaceCtx } from "@/store/workspace";

/** Wallet menus and connection prompts take precedence over the assistant (it steps aside while they are open). */
const walletDialog = (open: boolean) => useWorkspaceCtx.getState().setWalletDialog("wallet-menu", open);

export function WalletButton() {
  const { wallets, wallet, publicKey, connected, connecting, select, connect, disconnect } = useWallet();
  const requested = useRef(false);
  useEffect(() => {
    if (requested.current && wallet && !connected && !connecting) {
      requested.current = false;
      connect().catch(() => undefined); // user rejection is surfaced by the wallet itself
    }
  }, [wallet, connected, connecting, connect]);
  useEffect(() => { useWorkspaceCtx.getState().setWalletDialog("wallet-connecting", connecting); }, [connecting]);
  const detected = wallets.filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable);

  if (connected && publicKey) {
    const addr = publicKey.toBase58();
    return (
      <DropdownMenu.Root onOpenChange={walletDialog}>
        <DropdownMenu.Trigger asChild>
          <button className="flex h-8 items-center gap-2 rounded-md border border-line bg-raised px-2.5 text-[12px] font-medium text-fg hover:border-line-strong">
            {wallet?.adapter.icon && <img src={wallet.adapter.icon} alt="" width={14} height={14} />}
            <span className="num">{shortAddr(addr)}</span>
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} className="z-50 w-64 rounded-lg border border-line bg-surface p-1 text-[12px] shadow-[var(--shadow)]">
            <div className="px-2 py-2 text-fg-3">Connected with {wallet?.adapter.name} · Solana</div>
            <DropdownMenu.Item onSelect={() => navigator.clipboard?.writeText(addr)} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-fg-2 outline-none data-[highlighted]:bg-hover">
              <Copy size={14} /> Copy address
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => disconnect()} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-neg outline-none data-[highlighted]:bg-hover">
              <LogOut size={14} /> Disconnect
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    );
  }

  return (
    <DropdownMenu.Root onOpenChange={walletDialog}>
      <DropdownMenu.Trigger asChild>
        <button className="flex h-8 items-center gap-2 rounded-md bg-brand px-3 text-[12px] font-semibold text-white hover:bg-brand-hover disabled:opacity-60" disabled={connecting}>
          <WalletIcon size={14} aria-hidden />
          <span className="hidden sm:inline">{connecting ? "Connecting…" : "Connect wallet"}</span>
          <span className="sm:hidden">{connecting ? "…" : "Connect"}</span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 w-72 rounded-lg border border-line bg-surface p-2 text-[12px] shadow-[var(--shadow)]">
          <div className="flex items-center gap-2 px-1 pb-2">
            <AxiorMark size={14} />
            <span className="font-semibold text-fg">Connect a Solana wallet</span>
          </div>
          {detected.length === 0 ? (
            <div className="rounded-md bg-raised p-3 text-fg-3">
              <p className="font-medium text-fg-2">No Solana wallet detected in this browser.</p>
              <p className="mt-1">Install a Wallet Standard wallet such as Phantom, Solflare or Backpack, then reload. You can keep using Demo mode without a wallet.</p>
            </div>
          ) : (
            detected.map((w) => (
              <DropdownMenu.Item key={w.adapter.name} onSelect={() => { requested.current = true; select(w.adapter.name); }} className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-fg outline-none data-[highlighted]:bg-hover">
                <img src={w.adapter.icon} alt="" width={18} height={18} /> {w.adapter.name}
              </DropdownMenu.Item>
            ))
          )}
          <p className="mt-2 px-1 text-[11px] leading-snug text-fg-3">AXIOR is non-custodial. Connecting shares only your public address. AXIOR never asks for a seed phrase. It requests a signature only for a local-fork execution you explicitly authorize; mainnet signing is disabled in this release.</p>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
