"use client";
import { Fragment, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { SwapReport, PaperReport } from "../trade/ExecutionReport";
import { useWallet } from "@solana/wallet-adapter-react";
import { filterJournal, journalCsv, journalEntries, journalJson, journalReport, parseTags, JOURNAL_MIN_SAMPLE, type JournalEntry, type Mark, type ReceiptLabel } from "@axior/babygecko";
import { useApp } from "@/store/app";
import { useJournal } from "@/store/journal";
import { marksFrom, useTradablePrices } from "@/lib/hooks";
import { changeClass, fmtPct, fmtUsd } from "@/lib/format";
import { Badge, Panel } from "@/components/ui";

const DAY = 86_400_000;
const WINDOWS = [{ k: "1d", label: "Daily", days: 1 }, { k: "7d", label: "Weekly", days: 7 }, { k: "30d", label: "30 days", days: 30 }, { k: "all", label: "All", days: null }] as const;
const ist = (t: number) => new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const dur = (ms: number) => (ms >= DAY ? `${(ms / DAY).toFixed(1)} d` : ms >= 3600_000 ? `${(ms / 3600_000).toFixed(1)} h` : `${Math.max(1, Math.round(ms / 60_000))} min`);
const bps = (x: number | null) => (x == null ? "—" : `${x < 0 ? "−" : ""}${Math.abs(x).toFixed(1)} bps`);
const px = (x: number | null) => (x == null ? "—" : x >= 1 ? x.toLocaleString("en-US", { maximumFractionDigits: 4 }) : x.toPrecision(4));

function download(name: string, body: string, type: string) {
  const u = URL.createObjectURL(new Blob([body], { type }));
  const l = document.createElement("a"); l.href = u; l.download = name; l.click(); URL.revokeObjectURL(u);
}

function NoteEditor({ e, onDone }: { e: JournalEntry; onDone: () => void }) {
  const setNote = useJournal((s) => s.setNote);
  const [note, setN] = useState(e.note), [tags, setT] = useState(e.tags.join(", "));
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2" data-testid="journal-note-editor">
      <input aria-label="Note" data-testid="journal-note-input" value={note} onChange={(x) => setN(x.target.value)} maxLength={500} placeholder="Why you took it, what you saw…" className="min-w-[200px] flex-1 rounded border border-line bg-raised px-2 py-1 text-[12px]" />
      <input aria-label="Tags" data-testid="journal-tags-input" value={tags} onChange={(x) => setT(x.target.value)} placeholder="tags, comma separated" className="w-[180px] rounded border border-line bg-raised px-2 py-1 text-[12px]" />
      <button data-testid="journal-note-save" className="rounded bg-brand px-2 py-1 text-[11px] font-semibold text-white" onClick={() => { setNote(e.id, { note, tags: parseTags(tags) }); onDone(); }}>Save</button>
      <button className="text-[11px] text-fg-3" onClick={onDone}>Cancel</button>
    </div>
  );
}

/** Personal trading journal (§11): on demand, from your own receipts only, labels kept separate. Nothing is sent anywhere. */
export function Journal() {
  const demo = useApp((s) => s.demo);
  const receipts = useApp((s) => s.receipts);
  const { publicKey } = useWallet();
  const notes = useJournal((s) => s.notes);
  const clear = useJournal((s) => s.clear);
  const prices = useTradablePrices();
  const [win, setWin] = useState<(typeof WINDOWS)[number]["k"]>("7d");
  const [label, setLabel] = useState<ReceiptLabel>("PAPER");
  const [symbol, setSymbol] = useState(""), [tag, setTag] = useState(""), [text, setText] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [now] = useState(() => Date.now());

  const marks = useMemo(() => {
    const m: Record<string, Mark> = {};
    const at = prices.dataUpdatedAt || now;
    for (const [k, v] of Object.entries(marksFrom(prices.data?.data))) if (v) m[k] = { price: Number(v), at, source: "CoinGecko simple price" };
    return m;
  }, [prices.data, prices.dataUpdatedAt, now]);
  const wallet = publicKey?.toBase58() ?? null;
  const all = useMemo(() => journalEntries({ fills: demo?.fills ?? [], receipts: wallet ? receipts : [], wallet, notes, marks }), [demo?.fills, receipts, wallet, notes, marks]);
  const w = WINDOWS.find((x) => x.k === win)!;
  const from = w.days ? now - w.days * DAY : Math.min(now, ...all.map((e) => e.at)), to = now;
  const report = useMemo(() => journalReport(all, label, from, to), [all, label, from, to]);
  const counts = { PAPER: all.filter((e) => e.label === "PAPER").length, FORK: all.filter((e) => e.label === "FORK").length, MAINNET_SETTLED: all.filter((e) => e.label === "MAINNET_SETTLED").length };
  const shown = filterJournal(all, { label, symbol: symbol || null, tag: tag || null, text, from, to });
  const symbols = [...new Set(all.filter((e) => e.label === label).map((e) => e.symbol))];
  const tags = [...new Set(all.flatMap((e) => e.tags))];
  const paper = label === "PAPER";
  const selectedFill = paper && selected ? demo?.fills.find((f) => f.id === selected) : null;
  const selectedReceipt = selected && wallet ? receipts.find((r) => r.signature === selected && r.classification === label && r.wallet === wallet) : null;

  return (
    <Panel title={<span className="flex items-center gap-2">Journal <Badge tone="neutral">On demand · this browser</Badge></span>} className="mt-3">
      <div className="space-y-3 p-3" data-testid="journal">
        <p className="text-[11px] text-fg-3">Built from your own receipts when you open it. PAPER (demo), FORK and MAINNET_SETTLED are reported separately and never added together. Realized results are the demo engine&apos;s average-cost figures; live swaps have no cost basis, so no profit or loss is shown for them. Not tax advice.</p>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border border-line p-0.5" role="tablist" aria-label="Receipt label">
            {(["PAPER", "FORK", "MAINNET_SETTLED"] as const).map((l) => (
              <button key={l} role="tab" aria-selected={label === l} data-testid={`journal-label-${l}`} onClick={() => { setLabel(l); setSymbol(""); }} className={`rounded px-2 py-1 text-[11px] ${label === l ? "bg-raised font-semibold text-fg" : "text-fg-3"}`}>{l} <span className="num text-fg-3">{counts[l]}</span></button>
            ))}
          </div>
          <div className="flex rounded-md border border-line p-0.5" role="tablist" aria-label="Report window">
            {WINDOWS.map((x) => <button key={x.k} role="tab" aria-selected={win === x.k} data-testid={`journal-window-${x.k}`} onClick={() => setWin(x.k)} className={`rounded px-2 py-1 text-[11px] ${win === x.k ? "bg-raised font-semibold text-fg" : "text-fg-3"}`}>{x.label}</button>)}
          </div>
          <div className="ml-auto flex gap-2">
            <button data-testid="journal-export-csv" disabled={!shown.length} className="rounded border border-line px-2 py-1 text-[11px] disabled:opacity-40" onClick={() => download(`axior-journal-${label}-${win}.csv`, journalCsv(shown), "text/csv")}>Export CSV</button>
            <button data-testid="journal-export-json" disabled={!shown.length} className="rounded border border-line px-2 py-1 text-[11px] disabled:opacity-40" onClick={() => download(`axior-journal-${label}-${win}.json`, journalJson(shown, Date.now()), "application/json")}>Export JSON</button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 md:grid-cols-4" data-testid="journal-report">
          <Stat k="Trades" v={`${report.count}`} sub={`${report.perDay.toFixed(2)} per day · ${report.opens} opening / ${report.closes} closing`} />
          {paper ? <Stat k="Realized (average cost)" v={report.realized == null ? "None recorded" : fmtUsd(report.realized)} tone={report.realized == null ? "" : changeClass(report.realized)} sub={report.realizedCount ? `${report.realizedCount} closing fill${report.realizedCount === 1 ? "" : "s"}: ${report.wins} up, ${report.losses} down` : "Needs a closing fill"} />
            : <Stat k="Realized" v="Not computed" sub="No cost basis for live swaps" />}
          <Stat k="Fees" v={paper ? fmtUsd(report.fees ?? 0) : `${(report.feesSol ?? 0).toFixed(6)} SOL`} sub={paper ? (report.notional ? `on ${fmtUsd(report.notional)} notional` : undefined) : "Network fees from confirmed transactions"} />
          <Stat k="Average holding" v={report.avgHoldingMs == null ? "—" : dur(report.avgHoldingMs)} sub={report.holdingCount ? `${report.holdingCount} closed position${report.holdingCount === 1 ? "" : "s"}` : "Needs a closed position"} />
          <Stat k={paper ? "Execution vs reference" : "Output vs quote"} v={paper ? bps(report.execution?.weightedBps ?? null) : bps(report.worstLive?.shortfallBps ?? null)} sub={paper ? (report.execution ? `${report.execution.measured} measured, notional-weighted; negative = favorable` : "No spot fills") : report.worstLive ? "Worst swap; positive = received less than quoted" : "No swaps"} />
          <Stat k="Worst measured execution" v={paper ? (report.execution?.worst ? `${report.execution.worst.side.toLowerCase()} ${report.execution.worst.symbol} ${bps(report.execution.worst.shortfallBps)}` : "—") : report.worstLive ? `${report.worstLive.symbol} ${bps(report.worstLive.shortfallBps)}` : "—"} />
          <Stat k="Most traded" v={report.bySymbol[0] ? `${report.bySymbol[0].symbol} (${report.bySymbol[0].count})` : "—"} />
          <Stat k="Window" v={w.label} sub={`${ist(from)} → ${ist(to)} IST`} />
        </div>
        {report.sinceEntry.length > 0 && (
          <div className="text-[12px]" data-testid="journal-since-entry">
            <span className="text-fg-3">Price since entry (to the current CoinGecko mark; a price move, not your P&amp;L): </span>
            {report.sinceEntry.map((s) => <span key={`${s.symbol}${s.at}`} className="mr-3 num"><span className="text-fg-2">{s.symbol} {ist(s.at)}</span> <span className={changeClass(s.pct)}>{fmtPct(s.pct)}</span></span>)}
          </div>
        )}
        <div className="rounded border border-line bg-raised/40 p-2 text-[12px]" data-testid="journal-patterns">
          {report.sampleNote ? <span className="text-fg-3">{report.sampleNote}</span> : <ul className="list-disc pl-4">{report.patterns.map((p) => <li key={p}>{p}</li>)}</ul>}
          <div className="mt-1 text-[11px] text-fg-3">Observations from your receipts only (minimum {JOURNAL_MIN_SAMPLE} trades). No coaching and no predictions.</div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Filter by asset" data-testid="journal-filter-symbol" value={symbol} onChange={(x) => setSymbol(x.target.value)} className="rounded border border-line bg-raised px-2 py-1 text-[12px]"><option value="">All assets</option>{symbols.map((s) => <option key={s}>{s}</option>)}</select>
          <select aria-label="Filter by tag" data-testid="journal-filter-tag" value={tag} onChange={(x) => setTag(x.target.value)} className="rounded border border-line bg-raised px-2 py-1 text-[12px]"><option value="">All tags</option>{tags.map((s) => <option key={s}>{s}</option>)}</select>
          <input aria-label="Search notes" data-testid="journal-filter-text" value={text} onChange={(x) => setText(x.target.value)} placeholder="Search notes" className="w-[160px] rounded border border-line bg-raised px-2 py-1 text-[12px]" />
          <span className="text-[11px] text-fg-3">{shown.length} shown</span>
          <span className="ml-auto">
            {confirmClear ? (
              <span className="text-[11px]">Delete all journal notes and tags in this browser? <button data-testid="journal-clear-confirm" className="ml-1 text-neg" onClick={() => { clear(); setConfirmClear(false); }}>Delete</button> <button className="ml-1 text-fg-3" onClick={() => setConfirmClear(false)}>Keep</button></span>
            ) : <button data-testid="journal-clear" disabled={!Object.keys(notes).length} className="text-[11px] text-fg-3 disabled:opacity-40" onClick={() => setConfirmClear(true)}>Clear notes &amp; tags</button>}
          </span>
        </div>

        {shown.length === 0 ? (
          <p className="py-4 text-center text-[12px] text-fg-3" data-testid="journal-empty">{label === "PAPER" ? "No demo trades in this window." : wallet ? `No ${label} swap receipts recorded by AXIOR for this wallet in this window. Swaps made outside AXIOR are not included.` : "Connect a wallet to include its settled swap receipts. Nothing is read without a connected wallet."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-[12px]" data-testid="journal-table">
              <thead className="text-[11px] text-fg-3"><tr><th className="px-3 py-1.5 text-left font-medium">Time (IST)</th><th className="text-left font-medium">Trade</th><th className="text-right font-medium">Price</th><th className="text-right font-medium">{paper ? "vs reference" : "vs quote"}</th><th className="text-right font-medium">Fee</th><th className="text-right font-medium">Realized</th><th className="text-right font-medium">Held</th><th className="px-3 text-left font-medium">Note</th></tr></thead>
              <tbody>
                {shown.slice(0, 100).map((e) => (
                  <Fragment key={e.id}>
                    <tr className="border-t border-line align-top" data-testid="journal-row" data-label={e.label}>
                      <td className="px-3 py-1.5 num text-fg-3">{ist(e.at)}</td>
                      <td>
                        {e.detail} <Badge tone={e.label === "PAPER" ? "mint" : "brand"}>{e.label}</Badge>
                        {e.instrument !== "PERP" && (
                          <button data-testid="journal-execution" className="ml-1 text-[11px] text-brand-fg hover:underline" onClick={() => { setSelected(e.id); dialog.current?.showModal(); }}>
                            View execution
                          </button>
                        )}
                      </td>
                      <td className="num text-right">{px(e.fillPrice)}</td>
                      <td className="num text-right">{bps(e.shortfallBps)}</td>
                      <td className="num text-right">{e.fee != null ? fmtUsd(e.fee, { dp: 2 }) : e.feeSol != null ? `${e.feeSol.toFixed(6)} SOL` : "—"}</td>
                      <td className={`num text-right ${e.realizedPnl != null ? changeClass(e.realizedPnl) : ""}`}>{e.realizedPnl != null ? fmtUsd(e.realizedPnl) : "—"}</td>
                      <td className="num text-right">{e.holdingMs != null ? dur(e.holdingMs) : "—"}</td>
                      <td className="px-3">
                        {e.note && <div className="text-fg-2" data-testid="journal-note">{e.note}</div>}
                        {e.tags.length > 0 && <div className="flex flex-wrap gap-1">{e.tags.map((t) => <Badge key={t}>#{t}</Badge>)}</div>}
                        <button data-testid="journal-edit-note" className="text-[11px] text-brand-fg" onClick={() => setEditing(editing === e.id ? null : e.id)}>{e.note || e.tags.length ? "Edit" : "Add note"}</button>
                      </td>
                    </tr>
                    {editing === e.id && <tr><td colSpan={8}><NoteEditor e={e} onDone={() => setEditing(null)} /></td></tr>}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <dialog ref={dialog} aria-label="Execution details" className="m-auto max-h-[85dvh] w-[min(420px,92vw)] rounded-xl border border-line bg-surface p-3 text-fg backdrop:bg-black/60" onClose={() => setSelected(null)}>
          <div className="mb-2 flex items-center justify-between font-medium">
            <span>Trade details</span>
            <button className="rounded-md p-1.5 text-fg-2 hover:bg-hover" aria-label="Close execution details" onClick={() => dialog.current?.close()}><X size={17} /></button>
          </div>
          {selectedFill ? <PaperReport fill={selectedFill} /> : selectedReceipt ? <SwapReport receipt={selectedReceipt} /> : <p className="text-fg-3">No matching receipt in this account.</p>}
        </dialog>
        <p className="text-[11px] text-fg-3">To reset demo trades themselves, use Settings → Demo account. Clearing here removes only your notes and tags.</p>
      </div>
    </Panel>
  );
}

function Stat({ k, v, sub, tone }: { k: string; v: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded border border-line bg-surface p-2">
      <div className="text-[11px] text-fg-3">{k}</div>
      <div className={`num mt-0.5 text-[14px] font-semibold ${tone ?? ""}`}>{v}</div>
      {sub && <div className="mt-0.5 text-[11px] text-fg-3">{sub}</div>}
    </div>
  );
}
