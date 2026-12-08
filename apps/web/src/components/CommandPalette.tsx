"use client";
import { Command } from "cmdk";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useApp } from "@/store/app";
import { PRIMARY_NAV, SECONDARY_NAV, UTILITY_NAV } from "./nav";
import { TRADABLE, isRwa } from "@/lib/assets";
import { api } from "@/lib/api";

interface SearchHit { id: string; name: string; symbol: string; rank: number | null; thumb: string; solana: { assetId: string } | null }

export function CommandPalette() {
  const open = useApp((s) => s.paletteOpen);
  const setOpen = useApp((s) => s.setPaletteOpen);
  const { setMode, mode, theme, setTheme, resetWorkspace, density, setDensity } = useApp();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!useApp.getState().paletteOpen);
      } else if (e.key === "Escape" && useApp.getState().paletteOpen) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const search = useQuery({
    queryKey: ["search", debounced],
    queryFn: async () => (await api<SearchHit[]>(`/api/v1/search?q=${encodeURIComponent(debounced)}`)).data,
    enabled: open && debounced.length >= 2,
    staleTime: 600_000,
  });

  const go = (href: string) => {
    setOpen(false);
    setQ("");
    router.push(href);
  };

  if (!open) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label="Command palette" className="fixed inset-0 z-[60] flex items-start justify-center bg-black/55 px-3 pt-[12vh]" onClick={() => setOpen(false)}>
      <Command label="Command palette" className="w-full max-w-[560px] overflow-hidden rounded-xl border border-line-strong bg-surface shadow-[var(--shadow)]" onClick={(e) => e.stopPropagation()} loop>
        <Command.Input autoFocus value={q} onValueChange={setQ} placeholder="Search assets or type a command…" className="h-12 w-full border-b border-line bg-transparent px-4 text-[14px] text-fg outline-none placeholder:text-fg-3" />
        <Command.List className="max-h-[60vh] overflow-y-auto p-1.5 text-[13px]">
          <Command.Empty className="px-3 py-6 text-center text-fg-3">{search.isFetching ? "Searching CoinGecko…" : "No results"}</Command.Empty>
          <Command.Group heading="Trade" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:text-fg-3">
            {TRADABLE.map((a) => (
              <Command.Item key={a.id} value={`trade ${a.symbol} ${a.name} ${a.mint}`} onSelect={() => go(`/trade/${a.id}`)} className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 aria-selected:bg-hover">
                <span className="w-16 font-medium text-fg">{a.symbol}</span>
                <span className="flex-1 truncate text-fg-3">{a.name}</span>
                <span className="text-[11px] text-fg-3">{isRwa(a) ? "Tokenized equity" : "Spot"} · Jupiter</span>
              </Command.Item>
            ))}
          </Command.Group>
          {search.data && search.data.length > 0 && (
            <Command.Group heading="CoinGecko search" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:text-fg-3">
              {search.data.map((h) => (
                <Command.Item key={h.id} value={`cg ${h.symbol} ${h.name} ${h.id} ${debounced}`} onSelect={() => go(h.solana ? `/trade/${h.solana.assetId}` : `/markets?focus=${h.id}`)} className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 aria-selected:bg-hover">
                  <img src={h.thumb} alt="" width={16} height={16} className="rounded-full" />
                  <span className="w-16 font-medium text-fg">{h.symbol}</span>
                  <span className="flex-1 truncate text-fg-3">{h.name}</span>
                  <span className="text-[11px] text-fg-3">{h.solana ? "Tradable" : h.rank ? `#${h.rank} · data only` : "data only"}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}
          <Command.Group heading="Navigate" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:text-fg-3">
            {[...PRIMARY_NAV, ...SECONDARY_NAV, ...UTILITY_NAV].map((n) => (
              <Command.Item key={n.href} value={`go ${n.label}`} onSelect={() => go(n.href)} className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 aria-selected:bg-hover">
                <n.icon size={15} className="text-fg-3" /> {n.label}
              </Command.Item>
            ))}
          </Command.Group>
          <Command.Group heading="Actions" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:text-fg-3">
            <Command.Item value="switch mode demo live" onSelect={() => { setMode(mode === "demo" ? "live" : "demo"); setOpen(false); }} className="cursor-pointer rounded-md px-2 py-2 aria-selected:bg-hover">Switch to {mode === "demo" ? "Live" : "Demo"} mode</Command.Item>
            <Command.Item value="theme toggle light dark" onSelect={() => { setTheme(theme === "dark" ? "light" : "dark"); setOpen(false); }} className="cursor-pointer rounded-md px-2 py-2 aria-selected:bg-hover">Use {theme === "dark" ? "light" : "dark"} theme</Command.Item>
            <Command.Item value="density compact comfortable" onSelect={() => { setDensity(density === "compact" ? "comfortable" : "compact"); setOpen(false); }} className="cursor-pointer rounded-md px-2 py-2 aria-selected:bg-hover">Use {density === "compact" ? "comfortable" : "compact"} density</Command.Item>
            <Command.Item value="reset workspace layout default" onSelect={() => { resetWorkspace(); setOpen(false); }} className="cursor-pointer rounded-md px-2 py-2 aria-selected:bg-hover">Restore default trading layout</Command.Item>
          </Command.Group>
        </Command.List>
      </Command>
    </div>
  );
}
