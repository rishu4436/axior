import type { PageKind } from "./types";

/** Classify the current route (from the router, never from screen scraping). */
export function pageOf(pathname: string): PageKind {
  if (pathname === "/" ) return "home";
  if (/^\/markets/.test(pathname)) return "markets";
  if (/^\/trade/.test(pathname)) return "trade";
  if (/^\/intelligence\/asset\//.test(pathname)) return "research";
  if (/^\/intelligence/.test(pathname)) return "research_index";
  if (/^\/portfolio/.test(pathname)) return "portfolio";
  if (/^\/rwa/.test(pathname)) return "rwa";
  if (/^\/funding/.test(pathname)) return "funding";
  if (/^\/earn/.test(pathname)) return "earn";
  if (/^\/strategies/.test(pathname)) return "strategies";
  if (/^\/settings/.test(pathname)) return "settings";
  if (/^\/status/.test(pathname)) return "status";
  return "other";
}

export const PAGE_LABEL: Record<PageKind, string> = { home: "Home", markets: "Markets", trade: "Trade", research: "Research", research_index: "Research", portfolio: "Portfolio", rwa: "RWA", funding: "Funding", earn: "Earn & Borrow", strategies: "Strategies", settings: "Settings", status: "Status", other: "AXIOR" };

/** Context-specific suggested commands; each one is a genuine supported intent. */
export function suggestionsFor(page: PageKind, symbol: string | null): string[] {
  const s = symbol ?? "SOL";
  switch (page) {
    case "trade": case "research": return [`Draw ${s} support and resistance`, `${s} trend`, `Is ${s} safe? holders and liquidity`, `${s} news`, "Show RSI"];
    case "markets": return ["Scan Solana tokens up more than 5% with volume above 10m", "Compare SOL and JUP", "Top losers today"];
    case "portfolio": return ["Brief my portfolio", `${s} trend`, "Compare SOL and JitoSOL"];
    case "rwa": return ["NVDAx premium and market hours", "TSLAx issuer and underlying", "Compare NVDAx and TSLAx"];
    case "funding": return ["Compare funding rates", `${s} trend`];
    case "earn": return [`${s} liquidity and holders`, "Brief my portfolio"];
    case "strategies": return [`${s} trend`, "Compare SOL and JUP"];
    default: return [`Analyze ${s}`, "Scan Solana gainers with volume above 5m", "Compare SOL and BONK"];
  }
}
