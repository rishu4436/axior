/**
 * Portfolio stress simulator (spec §10.3). Pure, hypothetical, user-specified shocks only.
 * No correlations, no forecasts, never writes state. Prices/units come from the caller (demo ledger or read-only wallet).
 */
import type { CatalogEntry } from "./types";
import { defaultCatalog } from "./catalog";

export interface Shock { target: string; symbol: string; pct: number }
export interface StressPosition { canonicalId: string; symbol: string; units: number; mark: number | null; stable?: boolean }
export interface StressLoan { id: string; collateralCanonicalId: string; collateralSymbol: string; collateralUnits: number; debtUsd: number; liquidationLtv: number }
export interface StressRow { symbol: string; units: number; mark: number; value: number; shockPct: number; shockedValue: number; delta: number }
export interface StressLoanRow { id: string; collateralSymbol: string; collateralValue: number; shockedCollateralValue: number; debtUsd: number; health: number | null; shockedHealth: number | null; liquidatable: boolean }
export interface StressResult { rows: StressRow[]; unchanged: StressRow[]; unpriced: string[]; loans: StressLoanRow[]; total: number; shockedTotal: number; delta: number; unmatchedShocks: string[] }

const DOWN = "drops?|dropped|falls?|fell|crash(?:es|ed)?|dumps?|declines?|tanks?|goes down|down|loses?|sinks?|slides?|depegs?|depegged";
const UP = "rises?|rose|pumps?|gains?|goes up|up|jumps?|rallies|rally|surges?";
const STABLES = new Set(["usdc", "usdt"]);

/** Extract "ASSET <verb> N%" pairs. Also "stablecoins depeg N%" and "market/everything/crypto drops N%" (all non-stable holdings). */
export function parseShocks(text: string, cat: CatalogEntry[] = defaultCatalog()): { shocks: Shock[]; invalid: string[] } {
  const t = text.toLowerCase().normalize("NFKC");
  const shocks: Shock[] = []; const invalid: string[] = [];
  const aliases = cat.flatMap((e) => e.aliases.filter((a) => a.length >= 2).map((a) => ({ a, e }))).sort((x, y) => y.a.length - x.a.length);
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\&]/g, (c) => `\\${c}`);
  const groups: { re: string; target: (m: string) => { target: string; symbol: string } | null }[] = [
    { re: "stablecoins?|stables", target: () => ({ target: "*stable", symbol: "Stablecoins" }) },
    { re: "the market|market|everything|all crypto|crypto|all assets", target: () => ({ target: "*", symbol: "All non-stable assets" }) },
    { re: aliases.map((x) => esc(x.a)).join("|"), target: (m) => { const e = aliases.find((x) => x.a === m)?.e; return e ? { target: e.canonicalId, symbol: e.symbol } : null; } },
  ];
  const seen = new Set<string>();
  for (const g of groups) {
    const re = new RegExp(`(?:^|[^a-z0-9&$])\\$?(${g.re})(?![a-z0-9])\\s+(?:price\\s+)?(?:(${DOWN})|(${UP}))\\s+(?:by\\s+)?(-?\\d+(?:\\.\\d+)?)\\s*(%|percent|pc)`, "g");
    for (const m of t.matchAll(re)) {
      const tg = g.target(m[1]!); if (!tg || seen.has(tg.target)) continue;
      const n = Math.abs(Number(m[4]));
      if (!Number.isFinite(n) || n === 0) { invalid.push(m[0].trim()); continue; }
      const pct = m[2] ? -n : n;
      if (pct < -100) { invalid.push(`${m[0].trim()} (a price cannot fall more than 100%)`); continue; }
      if (pct > 1000) { invalid.push(`${m[0].trim()} (shocks above +1000% are not modeled)`); continue; }
      seen.add(tg.target); shocks.push({ ...tg, pct });
    }
  }
  return { shocks, invalid };
}

function shockFor(p: { canonicalId: string; symbol: string; stable?: boolean }, shocks: Shock[]): number | null {
  const direct = shocks.find((s) => s.target === p.canonicalId); if (direct) return direct.pct;
  const isStable = p.stable ?? STABLES.has(p.symbol.toLowerCase());
  if (isStable) { const s = shocks.find((x) => x.target === "*stable"); return s ? s.pct : null; }
  const all = shocks.find((x) => x.target === "*"); return all ? all.pct : null;
}

/** shocked value = units × mark × (1 + shock). Health = collateral × liquidation LTV / debt (e.g. 300 × 0.75 / 100 = 2.25). */
export function computeStress(positions: StressPosition[], shocks: Shock[], loans: StressLoan[] = []): StressResult {
  const rows: StressRow[] = []; const unchanged: StressRow[] = []; const unpriced: string[] = [];
  const marks = new Map<string, number>();
  for (const p of positions) {
    if (!(p.units > 0)) continue;
    if (p.mark == null || !Number.isFinite(p.mark) || p.mark <= 0) { unpriced.push(p.symbol); continue; }
    marks.set(p.canonicalId, p.mark);
    const s = shockFor(p, shocks); const value = p.units * p.mark;
    const shockedValue = s == null ? value : Math.max(0, value * (1 + s / 100));
    const row = { symbol: p.symbol, units: p.units, mark: p.mark, value, shockPct: s ?? 0, shockedValue, delta: shockedValue - value };
    (s == null ? unchanged : rows).push(row);
  }
  const loanRows: StressLoanRow[] = loans.map((l) => {
    const mark = marks.get(l.collateralCanonicalId) ?? null;
    const s = shockFor({ canonicalId: l.collateralCanonicalId, symbol: l.collateralSymbol }, shocks) ?? 0;
    const cv = mark == null ? NaN : l.collateralUnits * mark; const scv = Math.max(0, cv * (1 + s / 100));
    const h = (v: number) => (l.debtUsd > 0 && Number.isFinite(v) ? (v * l.liquidationLtv) / l.debtUsd : null);
    const sh = h(scv);
    return { id: l.id, collateralSymbol: l.collateralSymbol, collateralValue: cv, shockedCollateralValue: scv, debtUsd: l.debtUsd, health: h(cv), shockedHealth: sh, liquidatable: sh != null && sh < 1 };
  });
  const all = [...rows, ...unchanged];
  const total = all.reduce((a, r) => a + r.value, 0); const shockedTotal = all.reduce((a, r) => a + r.shockedValue, 0);
  const held = new Set(positions.filter((p) => p.units > 0).map((p) => p.canonicalId));
  const unmatchedShocks = shocks.filter((s) => !s.target.startsWith("*") && !held.has(s.target)).map((s) => s.symbol);
  return { rows, unchanged, unpriced, loans: loanRows, total, shockedTotal, delta: shockedTotal - total, unmatchedShocks };
}
