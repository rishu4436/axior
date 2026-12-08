"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ChevronsLeft, ChevronsRight, MoreHorizontal, X } from "lucide-react";
import { AxiorLogo } from "./Brand";
import { PRIMARY_NAV, SECONDARY_NAV, UTILITY_NAV, MOBILE_PRIMARY } from "./nav";
import { TopBar } from "./TopBar";
import { CommandPalette } from "./CommandPalette";
import { DemoPriceEngine } from "./DemoPriceEngine";
import { AlertEngine } from "./alerts/AlertEngine";
import { BuildBadge } from "./BuildBadge";
import { useApp } from "@/store/app";
import { BabyGecko, WorkspaceContextSync } from "./babygecko/BabyGecko";
import { GeckoMark } from "./babygecko/GeckoMark";
import { useBabyGecko } from "@/store/babygecko";

function RailLink({ item, collapsed, active }: { item: (typeof PRIMARY_NAV)[number]; collapsed: boolean; active: boolean }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      title={collapsed ? item.label : undefined}
      className={`group flex h-9 items-center gap-3 rounded-md px-2.5 text-[13px] transition-colors ${active ? "bg-raised text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"}`}
    >
      <Icon size={17} strokeWidth={1.75} className={active ? "text-brand-fg" : "text-fg-3 group-hover:text-fg-2"} aria-hidden />
      {!collapsed && <span className="truncate">{item.label}</span>}
    </Link>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const collapsed = useApp((s) => s.railCollapsed);
  const toggleRail = useApp((s) => s.toggleRail);
  const [hydrated, setHydrated] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => setHydrated(true), []);
  useEffect(() => setMoreOpen(false), [pathname]);
  const isCollapsed = hydrated && collapsed;

  return (
    <div className="flex h-dvh overflow-hidden bg-bg text-fg">
      {/* Desktop: single primary navigation rail */}
      <nav aria-label="Primary" className={`hidden shrink-0 flex-col border-r border-line bg-surface lg:flex ${isCollapsed ? "w-[60px]" : "w-[208px]"} transition-[width] duration-200`}>
        <Link href="/trade/sol" className="flex h-12 items-center gap-2.5 border-b border-line px-4" aria-label="AXIOR home">
          <AxiorLogo variant={isCollapsed ? "mark" : "lockup"} height={20} />
        </Link>
        <div className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-2">
          {PRIMARY_NAV.map((n) => (
            <RailLink key={n.href} item={n} collapsed={isCollapsed} active={n.match.test(pathname)} />
          ))}
          <button onClick={() => useBabyGecko.getState().set({ mode: useBabyGecko.getState().mode === "mini" ? "brief" : "mini" })} data-testid="rail-babygecko" title="BabyGecko · Available across all workspaces"
            className="mt-2 flex items-center gap-3 rounded-md border border-line px-2.5 py-2 text-left text-[12px] text-fg-2 hover:bg-hover hover:text-fg">
            <GeckoMark size={18} />
            {!isCollapsed && <span className="min-w-0"><span className="block font-medium text-fg">BabyGecko</span><span className="block text-[10px] leading-tight text-fg-3">Available across all workspaces</span></span>}
          </button>
        </div>
        <div className="flex flex-col gap-0.5 border-t border-line p-2">
          {UTILITY_NAV.map((n) => (
            <RailLink key={n.href} item={n} collapsed={isCollapsed} active={n.match.test(pathname)} />
          ))}
          <button onClick={toggleRail} className="flex h-8 items-center gap-3 rounded-md px-2.5 text-[12px] text-fg-3 hover:bg-hover hover:text-fg-2" aria-label={isCollapsed ? "Expand navigation" : "Collapse navigation"}>
            {isCollapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
            {!isCollapsed && <span>Collapse</span>}
          </button>
          <BuildBadge collapsed={isCollapsed} />
        </div>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main id="main" className={`min-h-0 flex-1 overflow-y-auto pb-28 ${pathname.startsWith("/trade") ? "lg:pb-0" : "lg:pb-20"}`}>{children}</main>
      </div>
      <WorkspaceContextSync />
      <BabyGecko />

      {/* Mobile: compact bottom navigation (desktop rail is hidden at this size) */}
      <nav aria-label="Primary mobile" className="fixed inset-x-0 bottom-0 z-40 flex h-14 items-stretch border-t border-line bg-surface/95 backdrop-blur lg:hidden">
        {PRIMARY_NAV.filter((n) => MOBILE_PRIMARY.includes(n.href)).map((n) => {
          const Icon = n.icon;
          const active = n.match.test(pathname);
          return (
            <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined} className={`flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] ${active ? "text-fg" : "text-fg-3"}`}>
              <Icon size={18} strokeWidth={1.75} className={active ? "text-brand-fg" : ""} aria-hidden />
              {n.short}
            </Link>
          );
        })}
        <button onClick={() => setMoreOpen(true)} className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] text-fg-3" aria-haspopup="dialog">
          <MoreHorizontal size={18} aria-hidden />
          More
        </button>
      </nav>
      {moreOpen && (
        <div role="dialog" aria-modal="true" aria-label="More destinations" className="fixed inset-0 z-50 flex items-end bg-black/50 lg:hidden" onClick={() => setMoreOpen(false)}>
          <div className="w-full rounded-t-xl border-t border-line bg-surface p-3 pb-6" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-[12px] font-semibold text-fg-2">More</span>
              <button onClick={() => setMoreOpen(false)} aria-label="Close" className="rounded p-1 text-fg-3 hover:text-fg"><X size={16} /></button>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {[...PRIMARY_NAV.filter((n) => !MOBILE_PRIMARY.includes(n.href)), ...SECONDARY_NAV, ...UTILITY_NAV].map((n) => (
                <RailLink key={n.href} item={n} collapsed={false} active={n.match.test(pathname)} />
              ))}
            </div>
            <div className="mt-2"><BuildBadge /></div>
          </div>
        </div>
      )}
      <CommandPalette />
      <DemoPriceEngine />
      <AlertEngine />
    </div>
  );
}
