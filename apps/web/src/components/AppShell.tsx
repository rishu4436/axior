"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowUpRight, ChevronsLeft, ChevronsRight, MoreHorizontal, X } from "lucide-react";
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
      aria-label={item.label} title={collapsed ? item.label : undefined}
      className={`rail-link group flex h-10 items-center gap-3 rounded-lg px-3 text-[13px] font-medium transition-colors ${active ? "bg-brand-soft text-brand-fg" : "text-fg-2 hover:bg-hover hover:text-fg"}`}
    >
      <Icon size={18} strokeWidth={1.75} className={active ? "text-brand-fg" : "text-fg-3 group-hover:text-fg-2"} aria-hidden />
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
      <nav aria-label="Primary" className={`main-rail hidden shrink-0 flex-col border-r border-line bg-surface lg:flex ${isCollapsed ? "w-[66px]" : "w-[192px]"} transition-[width] duration-200`}>
        <Link href="/trade/sol" className="flex h-[60px] shrink-0 items-center gap-2.5 border-b border-line px-[18px]" aria-label="AXIOR home">
          <AxiorLogo variant={isCollapsed ? "mark" : "lockup"} height={24} />
        </Link>
        <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2.5">
          {["Markets", "Workspace"].map((group, i) => (
            <div key={group} className="nav-group">
              {!isCollapsed && <div className="nav-label">{group}</div>}
              {PRIMARY_NAV.filter((n) => ["/trade/sol", "/futures", "/markets", "/rwa"].includes(n.href) === !i)
                .map((n) => <RailLink key={n.href} item={n} collapsed={isCollapsed} active={n.match.test(pathname)} />)}
            </div>
          ))}
          <div className="min-h-4 flex-1" />
          <button onClick={() => useBabyGecko.getState().set({ mode: "brief", tab: /^\/(trade\/|intelligence\/asset\/|research\/)/.test(pathname) ? "brief" : "chat" })} data-testid="rail-babygecko" title="BabyGecko · Available across all workspaces"
            aria-label="Ask BabyGecko" className={isCollapsed ? "grid w-full place-items-center py-1" : "gecko-card"}>
            <GeckoMark size={isCollapsed ? 34 : 74} />
            {!isCollapsed && <>
              <strong>BabyGecko</strong>
              <span className="sr-only">Available across all workspaces</span>
              <span className="gecko-ask">Ask a question <ArrowUpRight size={14}/></span>
            </>}
          </button>
        </div>
        <div className="rail-utilities flex shrink-0 flex-col gap-0.5 border-t border-line p-2.5">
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
        <main id="main" className={`min-h-0 flex-1 overflow-y-auto pb-28 ${(pathname.startsWith("/trade") || pathname.startsWith("/futures")) ? "lg:pb-0" : "lg:pb-20"}`}>{children}</main>
      </div>
      <WorkspaceContextSync />
      <BabyGecko />

      {/* Mobile: compact bottom navigation (desktop rail is hidden at this size) */}
      <nav aria-label="Primary mobile" className="mobile-dock fixed inset-x-0 bottom-0 z-40 flex h-14 items-stretch border-t border-line bg-surface/95 backdrop-blur lg:hidden">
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
