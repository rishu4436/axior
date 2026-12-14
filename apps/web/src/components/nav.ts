import { ChartNoAxesCombined, BarChart3, CandlestickChart, Landmark, Wallet, Percent, PiggyBank, FlaskConical, Sparkles, Activity, Settings, type LucideIcon } from "lucide-react";

export interface NavItem { href: string; label: string; icon: LucideIcon; short: string; match: RegExp }

export const PRIMARY_NAV: NavItem[] = [
  { href: "/markets", label: "Markets", short: "Markets", icon: BarChart3, match: /^\/markets/ },
  { href: "/trade/sol", label: "Trade", short: "Trade", icon: CandlestickChart, match: /^\/trade/ },
  { href: "/futures", label: "Futures", short: "Futures", icon: ChartNoAxesCombined, match: /^\/futures/ },
  { href: "/rwa", label: "RWA", short: "RWA", icon: Landmark, match: /^\/rwa/ },
  { href: "/portfolio", label: "Portfolio", short: "Portfolio", icon: Wallet, match: /^\/portfolio/ },
  { href: "/funding", label: "Funding", short: "Funding", icon: Percent, match: /^\/funding/ },
  { href: "/earn", label: "Earn & Borrow", short: "Earn", icon: PiggyBank, match: /^\/earn/ },
  { href: "/strategies", label: "Strategies", short: "Strategies", icon: FlaskConical, match: /^\/strategies/ },
];

/** Research routes stay available (BabyGecko links to them, and the command palette lists them) but are not a primary destination. */
export const SECONDARY_NAV: NavItem[] = [
  { href: "/intelligence", label: "Research & protection", short: "Research", icon: Sparkles, match: /^\/intelligence/ },
];

export const UTILITY_NAV: NavItem[] = [
  { href: "/status", label: "System status", short: "Status", icon: Activity, match: /^\/status/ },
  { href: "/settings", label: "Settings", short: "Settings", icon: Settings, match: /^\/settings/ },
];

/** Mobile bottom bar shows the five most-used destinations; the rest live in the "More" sheet. */
export const MOBILE_PRIMARY = ["/markets", "/trade/sol", "/futures", "/portfolio"];
