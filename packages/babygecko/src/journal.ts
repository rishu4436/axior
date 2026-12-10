/**
 * Personal trading journal (spec §11), computed on demand from the user's own receipts. Pure; no network, no storage.
 * - PAPER entries come from the demo ledger. Realized results use the demo engine's AVERAGE-COST lot method
 *   (it records realizedPnl per closing fill); nothing is re-derived or invented here. Not tax advice.
 * - FORK and MAINNET_SETTLED entries come from swap receipts AXIOR reconciled on chain. They carry quantities and the
 *   quote-vs-actual shortfall, but no USD cost basis, so no profit/loss is ever computed for them.
 * Labels are never mixed in one aggregate: reports are built per label.
 */
import { execRow, execSummary, toCsv, type ExecRow, type ExecSummary, type ReceiptLabel } from "./execution";

export const JOURNAL_MIN_SAMPLE = 10;
const DAY = 86_400_000;

export interface PaperFillIn {
  id: string; clientOrderId: string; at: number; instrument: "SPOT" | "PERP"; side: "BUY" | "SELL" | "LONG" | "SHORT" | "CLOSE";
  assetId: string; symbol: string; quantity: string; referencePrice: string; fillPrice: string; fee: string; realizedPnl: string | null;
  priceSource?: string; priceObservedAt?: number;
}
export interface LiveReceiptIn {
  classification: "FORK" | "MAINNET_SETTLED"; signature: string; slot: number; inputSymbol: string; outputSymbol: string;
  inputDecimals: number; outputDecimals: number; actualInAtomic: string; actualOutAtomic: string; minimumOutAtomic: string;
  shortfallBps: string; minimumRespected: boolean; feeLamports: string; wallet: string; reconciledAt: number;
}
export interface JournalNote { note: string; tags: string[] }
export interface Mark { price: number; at: number; source: string }

export interface JournalEntry {
  id: string; at: number; label: ReceiptLabel; instrument: "SPOT" | "PERP" | "SWAP"; side: string; symbol: string; assetId: string | null;
  quantity: number; fillPrice: number | null; referencePrice: number | null; notional: number | null;
  /** USD for PAPER; for live swaps the network fee is in SOL (feeSol) and fee is null. */
  fee: number | null; feeSol: number | null; realizedPnl: number | null;
  opening: boolean; closing: boolean; holdingMs: number | null;
  /** PAPER: shortfall vs reference at fill time. Live: actual output vs quote (positive = received less). */
  shortfallBps: number | null; shortfallBasis: "reference" | "quote" | null;
  /** Price move from the entry fill to the current mark (opening PAPER fills with a mark only). Price, not P&L. */
  sinceEntryPct: number | null; markAt: number | null; markSource: string | null;
  signature: string | null; detail: string; priceSource: string | null;
  note: string; tags: string[];
}

/** Normalizes demo fills (PAPER) and live swap receipts (FORK / MAINNET_SETTLED) into journal entries, newest first. */
export function journalEntries(input: { fills?: PaperFillIn[]; receipts?: LiveReceiptIn[]; wallet?: string | null; notes?: Record<string, JournalNote>; marks?: Record<string, Mark | undefined> }): JournalEntry[] {
  const notes = input.notes ?? {}, marks = input.marks ?? {};
  const out: JournalEntry[] = [];
  // Holding duration. Spot: from the fill that took the position off flat to each sell. Perps: open fill → its close.
  const qty: Record<string, number> = {}, start: Record<string, number | null> = {}, perpOpen: Record<string, number> = {};
  for (const f of [...(input.fills ?? [])].sort((a, b) => a.at - b.at)) {
    const q = Number(f.quantity), px = Number(f.fillPrice), ref = Number(f.referencePrice);
    let holdingMs: number | null = null;
    const opening = f.side === "BUY" || f.side === "LONG" || f.side === "SHORT";
    if (f.instrument === "SPOT") {
      const k = f.assetId, cur = qty[k] ?? 0;
      if (f.side === "BUY") { if (cur <= 1e-12) start[k] = f.at; qty[k] = cur + q; }
      else if (f.side === "SELL") { holdingMs = start[k] != null ? f.at - start[k]! : null; qty[k] = cur - q; if (qty[k]! <= 1e-12) { qty[k] = 0; start[k] = null; } }
    } else if (f.side === "CLOSE") {
      const o = perpOpen[f.clientOrderId.replace(/:close$/, "")];
      holdingMs = o != null ? f.at - o : null;
    } else perpOpen[f.clientOrderId] = f.at;
    const m = opening ? marks[f.assetId] : undefined;
    const row: ExecRow | null = f.instrument === "SPOT" && (f.side === "BUY" || f.side === "SELL")
      ? execRow({ id: f.id, at: f.at, side: f.side, symbol: f.symbol, quantity: q, referencePrice: ref > 0 ? ref : null, fillPrice: px, fee: f.fee !== "" ? Number(f.fee) : null, label: "PAPER" })
      : null;
    const n = notes[f.id];
    out.push({
      id: f.id, at: f.at, label: "PAPER", instrument: f.instrument, side: f.side, symbol: f.symbol, assetId: f.assetId,
      quantity: q, fillPrice: px, referencePrice: ref > 0 ? ref : null, notional: q * px,
      fee: f.fee !== "" && Number.isFinite(Number(f.fee)) ? Number(f.fee) : null, feeSol: null,
      realizedPnl: f.realizedPnl != null && f.realizedPnl !== "" ? Number(f.realizedPnl) : null,
      opening, closing: !opening, holdingMs,
      shortfallBps: row?.shortfallBps ?? null, shortfallBasis: row?.shortfallBps != null ? "reference" : null,
      sinceEntryPct: m && px > 0 ? ((m.price - px) / px) * 100 : null, markAt: m?.at ?? null, markSource: m?.source ?? null,
      signature: null, detail: `${f.instrument === "PERP" ? "Perp " : ""}${f.side.toLowerCase()} ${f.quantity} ${f.symbol}`, priceSource: f.priceSource ?? null,
      note: n?.note ?? "", tags: n?.tags ?? [],
    });
  }
  for (const r of input.receipts ?? []) {
    if (input.wallet && r.wallet !== input.wallet) continue;
    const inQ = Number(r.actualInAtomic) / 10 ** r.inputDecimals, outQ = Number(r.actualOutAtomic) / 10 ** r.outputDecimals;
    const n = notes[r.signature];
    out.push({
      id: r.signature, at: r.reconciledAt, label: r.classification, instrument: "SWAP", side: "SWAP", symbol: `${r.inputSymbol}→${r.outputSymbol}`, assetId: null,
      quantity: inQ, fillPrice: inQ > 0 ? outQ / inQ : null, referencePrice: null, notional: null,
      fee: null, feeSol: Number(r.feeLamports) / 1e9, realizedPnl: null, opening: false, closing: false, holdingMs: null,
      shortfallBps: Number.isFinite(Number(r.shortfallBps)) ? Number(r.shortfallBps) : null, shortfallBasis: "quote",
      sinceEntryPct: null, markAt: null, markSource: null, signature: r.signature,
      detail: `Swap ${fmtQ(inQ)} ${r.inputSymbol} → ${fmtQ(outQ)} ${r.outputSymbol}; minimum received ${r.minimumRespected ? "respected" : "NOT respected"}`, priceSource: null,
      note: n?.note ?? "", tags: n?.tags ?? [],
    });
  }
  return out.sort((a, b) => b.at - a.at);
}
const fmtQ = (x: number) => (x >= 1000 ? x.toFixed(2) : x >= 1 ? x.toFixed(4) : x.toPrecision(4));

export interface JournalFilter { label?: ReceiptLabel | null; symbol?: string | null; tag?: string | null; text?: string | null; from?: number | null; to?: number | null }
export function filterJournal(entries: JournalEntry[], f: JournalFilter): JournalEntry[] {
  const t = f.text?.trim().toLowerCase();
  return entries.filter((e) =>
    (!f.label || e.label === f.label) && (!f.symbol || e.symbol === f.symbol) && (!f.tag || e.tags.includes(f.tag)) &&
    (f.from == null || e.at >= f.from) && (f.to == null || e.at <= f.to) &&
    (!t || `${e.detail} ${e.note} ${e.tags.join(" ")}`.toLowerCase().includes(t)));
}

/** "a, #b,  c" → ["a","b","c"] (lowercase, unique, max 8 × 24 chars). */
export function parseTags(s: string): string[] {
  return [...new Set(s.split(/[,\s]+/).map((x) => x.replace(/^#/, "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 24)).filter(Boolean))].slice(0, 8);
}

export interface JournalReport {
  label: ReceiptLabel; from: number; to: number; days: number;
  count: number; opens: number; closes: number; perDay: number;
  notional: number | null; fees: number | null; feesSol: number | null;
  /** Sum of recorded realized results (average cost, PAPER only); null when none recorded. */
  realized: number | null; realizedCount: number; wins: number; losses: number;
  avgHoldingMs: number | null; holdingCount: number;
  execution: ExecSummary | null; worstLive: JournalEntry | null;
  bySymbol: { symbol: string; count: number; notional: number | null }[];
  /** Observations only when count ≥ JOURNAL_MIN_SAMPLE; otherwise sampleNote says why there are none. */
  patterns: string[]; sampleNote: string | null;
  sinceEntry: { symbol: string; at: number; pct: number; markAt: number; markSource: string }[];
}

/** On-demand report for one label over [from, to]. Never mixes labels; never infers P&L where none was recorded. */
export function journalReport(all: JournalEntry[], label: ReceiptLabel, from: number, to: number): JournalReport {
  const es = all.filter((e) => e.label === label && e.at >= from && e.at <= to);
  const days = Math.max(1, (to - from) / DAY);
  const paper = label === "PAPER";
  const realizedRows = es.filter((e) => e.realizedPnl != null);
  const holds = es.filter((e) => e.holdingMs != null);
  const exRows = paper ? es.filter((e) => e.instrument === "SPOT" && (e.side === "BUY" || e.side === "SELL")).map((e) =>
    execRow({ id: e.id, at: e.at, side: e.side as "BUY" | "SELL", symbol: e.symbol, quantity: e.quantity, referencePrice: e.referencePrice, fillPrice: e.fillPrice ?? 0, fee: e.fee, label })) : [];
  const sym = new Map<string, { symbol: string; count: number; notional: number | null }>();
  for (const e of es) { const s = sym.get(e.symbol) ?? { symbol: e.symbol, count: 0, notional: paper ? 0 : null }; s.count++; if (s.notional != null && e.notional != null) s.notional += e.notional; sym.set(e.symbol, s); }
  const bySymbol = [...sym.values()].sort((a, b) => b.count - a.count);
  const live = es.filter((e) => e.shortfallBps != null);
  const execution = exRows.length ? execSummary(exRows) : null;
  const notional = paper ? es.reduce((s, e) => s + (e.notional ?? 0), 0) : null;
  const fees = paper ? es.reduce((s, e) => s + (e.fee ?? 0), 0) : null;
  const patterns: string[] = [];
  let sampleNote: string | null = null;
  if (es.length < JOURNAL_MIN_SAMPLE) sampleNote = `${es.length} ${label} trade${es.length === 1 ? "" : "s"} in this window: fewer than ${JOURNAL_MIN_SAMPLE}, so no patterns are described.`;
  else {
    const top = bySymbol[0]!;
    patterns.push(`${top.symbol} was ${Math.round((top.count / es.length) * 100)}% of trades (${top.count} of ${es.length}).`);
    if (execution && execution.measured >= JOURNAL_MIN_SAMPLE) {
      const adverse = exRows.filter((r) => (r.shortfallBps ?? 0) > 0).length;
      patterns.push(`${adverse} of ${execution.measured} measured fills were worse than the reference price at fill time.`);
    }
    if (paper && notional && fees != null) patterns.push(`Fees were ${((fees / notional) * 1e4).toFixed(1)} bps of traded notional.`);
    if (!paper && live.length >= JOURNAL_MIN_SAMPLE) patterns.push(`${live.filter((e) => e.shortfallBps! > 0).length} of ${live.length} swaps returned less than quoted.`);
    const perHour = new Map<number, number>();
    for (const e of es) { const h = new Date(e.at + 5.5 * 3600_000).getUTCHours(); perHour.set(h, (perHour.get(h) ?? 0) + 1); }
    const [bh, bc] = [...perHour.entries()].sort((a, b) => b[1] - a[1])[0]!;
    if (bc / es.length >= 0.3) patterns.push(`${bc} of ${es.length} trades were placed between ${String(bh).padStart(2, "0")}:00 and ${String((bh + 1) % 24).padStart(2, "0")}:00 IST.`);
  }
  return {
    label, from, to, days, count: es.length, opens: es.filter((e) => e.opening).length, closes: es.filter((e) => e.closing).length, perDay: es.length / days,
    notional, fees, feesSol: paper ? null : es.reduce((s, e) => s + (e.feeSol ?? 0), 0),
    realized: realizedRows.length ? realizedRows.reduce((s, e) => s + e.realizedPnl!, 0) : null, realizedCount: realizedRows.length,
    wins: realizedRows.filter((e) => e.realizedPnl! > 0).length, losses: realizedRows.filter((e) => e.realizedPnl! < 0).length,
    avgHoldingMs: holds.length ? holds.reduce((s, e) => s + e.holdingMs!, 0) / holds.length : null, holdingCount: holds.length,
    execution, worstLive: !paper && live.length ? live.reduce((a, b) => (b.shortfallBps! > a.shortfallBps! ? b : a)) : null,
    bySymbol, patterns, sampleNote,
    sinceEntry: es.filter((e) => e.sinceEntryPct != null).slice(0, 5).map((e) => ({ symbol: e.symbol, at: e.at, pct: e.sinceEntryPct!, markAt: e.markAt!, markSource: e.markSource! })),
  };
}

/** "today"/"daily" → 1 day, "this week"/"weekly" → 7, "this month" → 30, else null (all). */
export function journalWindowDays(text: string): number | null {
  if (/\b(today|daily|24\s*h(ours?)?|last day)\b/i.test(text)) return 1;
  if (/\b(this week|weekly|7\s*d(ays?)?|last week)\b/i.test(text)) return 7;
  if (/\b(this month|monthly|30\s*d(ays?)?|last month)\b/i.test(text)) return 30;
  return null;
}

export const JOURNAL_CSV_HEAD = ["time_utc", "label", "instrument", "side", "symbol", "quantity", "fill_price", "reference_price", "price_source", "notional_usd", "fee_usd", "network_fee_sol", "realized_pnl_usd_avg_cost", "shortfall_bps", "shortfall_basis", "holding_hours", "signature", "receipt_id", "note", "tags"];
export function journalCsv(entries: JournalEntry[]): string {
  return toCsv(JOURNAL_CSV_HEAD, entries.map((e) => [
    new Date(e.at).toISOString(), e.label, e.instrument, e.side, e.symbol, e.quantity, e.fillPrice, e.referencePrice, e.priceSource, e.notional, e.fee, e.feeSol,
    e.realizedPnl, e.shortfallBps == null ? null : Number(e.shortfallBps.toFixed(2)), e.shortfallBasis, e.holdingMs == null ? null : Number((e.holdingMs / 3600_000).toFixed(2)),
    e.signature, e.id, e.note, e.tags.join(" "),
  ]));
}
export function journalJson(entries: JournalEntry[], generatedAt: number): string {
  return JSON.stringify({ generatedAt: new Date(generatedAt).toISOString(), lotMethod: "average cost (PAPER only; live swaps carry no cost basis)", note: "Labels PAPER, FORK and MAINNET_SETTLED are separate and never aggregated together.", entries }, null, 2);
}
