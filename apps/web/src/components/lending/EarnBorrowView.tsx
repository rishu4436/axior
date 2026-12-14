"use client";
import { useEffect, useMemo, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useQuery } from "@tanstack/react-query";
import type { BorrowMarket, EarnMarket } from "@axior/lending";
import { apyToApr, borrowCapacity } from "@axior/lending";
import { Dec } from "@axior/financial-engine";
import { api } from "@/lib/api";
import { fmtUsd, shortAddr } from "@/lib/format";
import { useApp } from "@/store/app";
import { Badge, ErrorNote, Panel, Segmented, SourceTag } from "@/components/ui";
import { AxiorLoader } from "@/components/Brand";
import { LendingExecution, useLendingTarget, type LendingActionReq } from "./LendingExecution";
import { DemoLoanPanel } from "./DemoLoanPanel";
import { LiquidityPlanner } from "./LiquidityPlanner";

interface Snapshot { borrow: BorrowMarket[]; earn: EarnMarket[]; sources: { name: string; ok: boolean; error?: string; fetchedAt: number }[] }
type Tab = "borrow" | "earn" | "positions" | "lp";
type VenueF = "all" | "jupiter-lend" | "kamino";
const VENUE = { "jupiter-lend": "Jupiter Lend", kamino: "Kamino" } as const;
const XSTOCK = /^[A-Z]{1,5}x$/;
const pct = (f: number | null | undefined, dp = 2) => (f == null ? "—" : `${(f * 100).toFixed(dp)}%`);
/** Show rates on a comparable APR basis; Kamino publishes APY. */
const aprOf = (rate: number | null, kind: "APR" | "APY") => (rate == null ? null : kind === "APY" ? apyToApr(rate) : rate);
const atomicUi = (atomic: string | null, dec: number | null) => (atomic == null || dec == null ? null : Number(Dec.fromAtomic(BigInt(atomic), dec).toString(2)));
const toAtomic = (ui: string, dec: number | null) => {
  if (dec == null || !/^\d*\.?\d*$/.test(ui) || ui === "" || ui === ".") return null;
  try { const a = Dec.from(ui).toAtomic(dec); return a > 0n ? a.toString() : null; } catch { return null; }
};

export function EarnBorrowView() {
  const q = useQuery({ queryKey: ["lending-markets"], queryFn: () => api<Snapshot>("/api/v1/lending/markets"), refetchInterval: 60_000 });
  const [tab, setTab] = useState<Tab>("borrow");
  const [venue, setVenue] = useState<VenueF>("all");
  const [xOnly, setXOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  // Deep link from the RWA workspace: /earn?collateral=NVDAx
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get("collateral");
    if (c) { setSearch(c); setXOnly(XSTOCK.test(c)); }
    if (new URLSearchParams(window.location.search).get("tab") === "lp") setTab("lp");
  }, []);
  const d = q.data?.data;
  const borrow = useMemo(() => (d?.borrow ?? []).filter((m) => (venue === "all" || m.venue === venue) && (!xOnly || XSTOCK.test(m.collateral.symbol)) && (!search || `${m.collateral.symbol} ${m.debt.symbol}`.toLowerCase().includes(search.toLowerCase()))).sort((a, b) => (b.totalCollateralUsd ?? 0) - (a.totalCollateralUsd ?? 0)), [d, venue, xOnly, search]);
  const earn = useMemo(() => (d?.earn ?? []).filter((m) => (venue === "all" || m.venue === venue) && (!search || m.asset.symbol.toLowerCase().includes(search.toLowerCase()))).sort((a, b) => (aprOf(b.totalRate, b.rateKind) ?? 0) - (aprOf(a.totalRate, a.rateKind) ?? 0)), [d, venue, search]);
  const selected = tab === "borrow" ? borrow.find((m) => `${m.venue}:${m.id}` === sel) : undefined;
  const selectedEarn = tab === "earn" ? earn.find((m) => `${m.venue}:${m.id}` === sel) : undefined;
  const xPairs = (d?.borrow ?? []).filter((m) => XSTOCK.test(m.collateral.symbol));
  const stableEarn = (d?.earn ?? []).filter((m) => /^USD/.test(m.asset.symbol)).map((m) => aprOf(m.totalRate, m.rateKind) ?? 0);

  return (
    <div className="mx-auto flex h-full max-w-[1400px] flex-col p-3 lg:p-6">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-[16px] font-semibold">Earn &amp; Borrow</h1>
          <p className="text-[12px] text-fg-3">Live lending markets from Jupiter Lend and Kamino. Rates, LTVs and capacity come straight from each protocol&apos;s API; nothing here is estimated.</p>
        </div>
        <SourceTag source={q.data?.meta.source ? "Jupiter Lend + Kamino APIs" : undefined} fetchedAt={q.data?.meta.fetchedAt} />
      </div>
      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Borrow pairs" value={d ? String(d.borrow.length) : "—"} />
        <Stat label="xStock collateral pairs" value={d ? String(xPairs.length) : "—"} />
        <Stat label="Best stablecoin supply (APR)" value={stableEarn.length ? pct(Math.max(...stableEarn)) : "—"} />
        <Stat label="Sources" value={d ? d.sources.map((s) => `${s.name.replace("-", " ")} ${s.ok ? "✓" : "✗"}`).join(" · ") : "—"} small />
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Segmented label="View" value={tab} onChange={(v) => { setTab(v); setSel(null); }} options={[{ value: "borrow", label: "Borrow" }, { value: "earn", label: "Earn" }, { value: "positions", label: "Activity" }, { value: "lp", label: "Liquidity Planner" }]} />
        {tab !== "positions" && tab !== "lp" && <Segmented label="Venue" value={venue} onChange={setVenue} options={[{ value: "all", label: "All" }, { value: "jupiter-lend", label: "Jupiter Lend" }, { value: "kamino", label: "Kamino" }]} />}
        {tab === "borrow" && <label className="flex items-center gap-1.5 text-[12px] text-fg-2"><input type="checkbox" checked={xOnly} onChange={(e) => setXOnly(e.target.checked)} data-testid="xstock-only" />xStock collateral</label>}
        {tab !== "positions" && tab !== "lp" && <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter by token" aria-label="Filter by token" className="h-7 w-40 rounded-md border border-line bg-surface px-2 text-[12px]" />}
      </div>
      {tab === "lp" ? <LiquidityPlanner /> : <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Panel className="flex min-h-0 flex-col" title={tab === "borrow" ? `Borrow markets (${borrow.length})` : tab === "earn" ? `Earn markets (${earn.length})` : "Lending receipts for this wallet"}>
          <div className="min-h-0 flex-1 overflow-auto">
            {q.isLoading ? <div className="flex justify-center py-16"><AxiorLoader variant="lockup" size={48} /></div> : q.error ? <ErrorNote error={q.error} /> : tab === "borrow" ? (
              <table className="w-full min-w-[860px] text-[12px]" data-testid="borrow-table">
                <thead className="sticky top-0 bg-surface text-fg-3"><tr className="border-b border-line">{["Venue", "Collateral → Debt", "Max LTV", "Liq. LTV", "Borrow rate", "Collateral yield", "Borrowable", "Collateral TVL"].map((h, i) => <th key={h} className={`px-3 py-2 font-medium ${i < 2 ? "text-left" : "text-right"}`}>{h}</th>)}</tr></thead>
                <tbody>
                  {borrow.map((m) => {
                    const k = `${m.venue}:${m.id}`;
                    const bUi = atomicUi(m.borrowableAtomic, m.debt.decimals);
                    return (
                      <tr key={k} onClick={() => setSel(k)} aria-selected={sel === k} className={`cursor-pointer border-b border-line/70 hover:bg-raised ${sel === k ? "bg-brand-soft/40" : ""}`} data-market={k}>
                        <td className="px-3 py-2 text-fg-2">{VENUE[m.venue]}{m.venue === "jupiter-lend" && <span className="text-fg-3"> #{m.id}</span>}</td>
                        <td className="px-3 py-2"><span className="font-medium">{m.collateral.symbol}</span> <span className="text-fg-3">→</span> {m.debt.symbol}{XSTOCK.test(m.collateral.symbol) && <span className="ml-1.5"><Badge tone="mint">RWA</Badge></span>}</td>
                        <td className="num px-3 py-2 text-right">{pct(m.maxLtv, 0)}</td>
                        <td className="num px-3 py-2 text-right">{pct(m.liquidationThreshold, 0)}</td>
                        <td className="num px-3 py-2 text-right" title={m.rateKind === "APY" ? `Published APY ${pct(m.borrowRate)}` : "Published APR"}>{pct(aprOf(m.borrowRate, m.rateKind))}<span className="ml-1 text-[10px] text-fg-3">{m.rateKind === "APY" ? "APR≈" : "APR"}</span></td>
                        <td className="num px-3 py-2 text-right">{pct(aprOf(m.collateralSupplyApr, m.rateKind))}</td>
                        <td className="num px-3 py-2 text-right">{bUi == null ? "—" : `${bUi.toLocaleString(undefined, { maximumFractionDigits: 0 })} ${m.debt.symbol}`}</td>
                        <td className="num px-3 py-2 text-right">{fmtUsd(m.totalCollateralUsd, { compact: true })}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : tab === "earn" ? (
              <table className="w-full min-w-[640px] text-[12px]" data-testid="earn-table">
                <thead className="sticky top-0 bg-surface text-fg-3"><tr className="border-b border-line">{["Venue", "Asset", "Supply rate", "Rewards", "Total", "Deposits"].map((h, i) => <th key={h} className={`px-3 py-2 font-medium ${i < 2 ? "text-left" : "text-right"}`}>{h}</th>)}</tr></thead>
                <tbody>
                  {earn.map((m) => {
                    const k = `${m.venue}:${m.id}`;
                    const dep = atomicUi(m.totalAssetsAtomic, m.asset.decimals);
                    return (
                      <tr key={k} onClick={() => setSel(k)} className={`cursor-pointer border-b border-line/70 hover:bg-raised ${sel === k ? "bg-brand-soft/40" : ""}`} data-market={k}>
                        <td className="px-3 py-2 text-fg-2">{VENUE[m.venue]}</td>
                        <td className="px-3 py-2 font-medium">{m.asset.symbol}{m.shareToken && <span className="ml-1 text-[11px] text-fg-3">→ {m.shareToken.symbol}</span>}</td>
                        <td className="num px-3 py-2 text-right">{pct(aprOf(m.supplyRate, m.rateKind))}</td>
                        <td className="num px-3 py-2 text-right">{m.rewardsRate == null ? "—" : pct(m.rewardsRate)}</td>
                        <td className="num px-3 py-2 text-right font-medium">{pct(aprOf(m.totalRate, m.rateKind))}<span className="ml-1 text-[10px] text-fg-3">{m.rateKind === "APY" ? "APR≈" : "APR"}</span></td>
                        <td className="num px-3 py-2 text-right">{dep == null ? "—" : fmtUsd(m.asset.priceUsd == null ? null : dep * m.asset.priceUsd, { compact: true })}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : <LendingActivity />}
          </div>
          <p className="border-t border-line px-3 py-1.5 text-[10px] text-fg-3">Kamino publishes APY; AXIOR shows the hourly-compounding APR equivalent (marked APR≈) so venues compare like for like. Hover for the published figure.</p>
        </Panel>
        <div className="min-h-0 overflow-auto">
          {selected ? <BorrowDetail m={selected} /> : selectedEarn ? <EarnDetail m={selectedEarn} /> : (
            <Panel title="Details"><p className="p-3 text-[12px] text-fg-3">{tab === "positions" ? "Receipts saved in this browser are labeled by network." : "Select a market to see capacity, liquidation math and the transaction flow."}</p></Panel>
          )}
        </div>
      </div>}
    </div>
  );
}

function Stat({ label, value, small }: { label: string; value: string; small?: boolean }) {
  return <div className="rounded-[var(--radius-card)] border border-line bg-surface p-3"><div className="text-[11px] text-fg-3">{label}</div><div className={`num font-semibold ${small ? "text-[12px]" : "text-[18px]"}`}>{value}</div></div>;
}
const KV = ({ k, v }: { k: string; v: React.ReactNode }) => <div className="flex justify-between gap-3 py-0.5 text-[12px]"><span className="text-fg-3">{k}</span><span className="num text-right">{v}</span></div>;

type BorrowMode = "open" | "repay" | "withdraw" | "close";
function BorrowDetail({ m }: { m: BorrowMarket }) {
  const address = useWallet().publicKey?.toBase58();
  const receipts = useApp((s) => s.lendingReceipts).filter((r) => address && r.wallet === address);
  const [colQty, setColQty] = useState("1");
  const [debtQty, setDebtQty] = useState("");
  const [mode, setMode] = useState<BorrowMode>("open");
  const [positionId, setPositionId] = useState("");
  const network = useLendingTarget();
  useEffect(() => { setPositionId(""); }, [address, network.target, m.id]);
  const classification = network.target === "fork" ? "FORK" : "MAINNET_SETTLED";
  const myPositions = [...new Set(receipts.filter((r) => r.classification === classification && r.vaultId === Number(m.id) && r.nftId != null).map((r) => r.nftId!))];
  const cp = m.collateral.priceUsd, dp = m.debt.priceUsd;
  const calc = cp != null && dp != null && /^\d*\.?\d+$/.test(colQty) ? borrowCapacity({ collateralQty: Dec.from(colQty), collateralPrice: Dec.from(String(cp)), debtQty: Dec.from(/^\d*\.?\d+$/.test(debtQty) ? debtQty : "0"), debtPrice: Dec.from(String(dp)), maxLtv: Dec.from(String(m.maxLtv)), liquidationThreshold: m.liquidationThreshold == null ? null : Dec.from(String(m.liquidationThreshold)) }) : null;
  const maxDebt = calc && dp ? Number(calc.maxDebtUsd.toString(6)) / dp : null;
  const pid = mode === "open" ? (positionId ? Number(positionId) : 0) : Number(positionId || myPositions[0] || 0);
  const colA = toAtomic(colQty, m.collateral.decimals), debtA = toAtomic(debtQty, m.debt.decimals);
  let action: LendingActionReq | null = null;
  if (m.venue === "jupiter-lend") {
    const vaultId = Number(m.id);
    if (mode === "open" && (colA || debtA)) action = { kind: "borrow-operate", vaultId, positionId: pid, colAmount: colA ?? "0", debtAmount: debtA ?? "0" };
    if (mode === "repay" && debtA && pid > 0) action = { kind: "borrow-operate", vaultId, positionId: pid, colAmount: "0", debtAmount: `-${debtA}` };
    if (mode === "withdraw" && colA && pid > 0) action = { kind: "borrow-operate", vaultId, positionId: pid, colAmount: `-${colA}`, debtAmount: "0" };
    if (mode === "close" && pid > 0) action = { kind: "borrow-operate", vaultId, positionId: pid, colAmount: "0", debtAmount: "0", colMax: true, debtMax: true };
  }
  const overMax = mode === "open" && calc && maxDebt != null && /^\d*\.?\d+$/.test(debtQty) && Number(debtQty) > maxDebt;
  const tokens = { [m.collateral.mint]: { symbol: m.collateral.symbol, decimals: m.collateral.decimals }, [m.debt.mint]: { symbol: m.debt.symbol, decimals: m.debt.decimals } };
  return (
    <div className="space-y-3" data-testid="borrow-detail">
      <Panel title={`${m.collateral.symbol} → ${m.debt.symbol} · ${VENUE[m.venue]}${m.venue === "jupiter-lend" ? ` vault ${m.id}` : ""}`}>
        <div className="space-y-0.5 p-3">
          <KV k="Max LTV / liquidation LTV" v={`${pct(m.maxLtv, 0)} / ${pct(m.liquidationThreshold, 0)}`} />
          <KV k={`Borrow rate (${m.rateKind} published)`} v={pct(m.borrowRate)} />
          <KV k={`${m.collateral.symbol} price (venue)`} v={cp == null ? "Unknown" : fmtUsd(cp)} />
          <KV k="Borrowable now" v={m.borrowableAtomic && m.debt.decimals != null ? `${atomicUi(m.borrowableAtomic, m.debt.decimals)?.toLocaleString()} ${m.debt.symbol}` : "Not reported"} />
          {m.minimumBorrowAtomic && m.debt.decimals != null && <KV k="Minimum borrow" v={`${atomicUi(m.minimumBorrowAtomic, m.debt.decimals)} ${m.debt.symbol}`} />}
          <KV k="Collateral mint" v={<span title={m.collateral.mint}>{shortAddr(m.collateral.mint)}</span>} />
          <p className="pt-1 text-[10px] text-fg-3">Source: {m.source}</p>
        </div>
      </Panel>
      <Panel title="Capacity & liquidation">
        <div className="space-y-2 p-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] text-fg-3">Collateral ({m.collateral.symbol})<input value={colQty} onChange={(e) => setColQty(e.target.value)} inputMode="decimal" className="num mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-2 text-[12px] text-fg" data-testid="col-qty" /></label>
            <label className="text-[11px] text-fg-3">Debt ({m.debt.symbol})<input value={debtQty} onChange={(e) => setDebtQty(e.target.value)} inputMode="decimal" placeholder={maxDebt ? `max ${maxDebt.toFixed(2)}` : ""} className="num mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-2 text-[12px] text-fg" data-testid="debt-qty" /></label>
          </div>
          {calc ? (
            <div data-testid="capacity">
              <KV k="Collateral value" v={fmtUsd(Number(calc.collateralUsd.toString(2)))} />
              <KV k="Max borrow at max LTV" v={`${maxDebt?.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${m.debt.symbol}`} />
              <KV k="LTV" v={calc.ltv ? pct(Number(calc.ltv.toString(6))) : "—"} />
              <KV k="Health (liq. LTV × collateral / debt)" v={calc.health ? calc.health.toString(3) : "—"} />
              <KV k={`Liquidation price (${m.collateral.symbol})`} v={calc.liquidationPrice ? fmtUsd(Number(calc.liquidationPrice.toString(6))) : "—"} />
              <KV k="Price drop to liquidation" v={calc.distanceToLiquidation ? pct(Number(calc.distanceToLiquidation.toString(6))) : "—"} />
              {overMax && <p className="text-[11px] text-neg">Above the maximum LTV. The protocol will reject this borrow.</p>}
            </div>
          ) : <p className="text-[12px] text-fg-3">Price unavailable from the venue; capacity cannot be computed.</p>}
          <p className="text-[10px] text-fg-3">Fixed-point math on the venue&apos;s own oracle-derived price. On-chain liquidation uses the protocol oracle at execution time.</p>
        </div>
      </Panel>
      <DemoLoanPanel m={m} />
      {m.venue === "jupiter-lend" ? (
        <Panel title="Transaction">
          <div className="space-y-2 p-3">
            <Segmented label="Operation" value={mode} onChange={setMode} options={[{ value: "open", label: "Supply / borrow" }, { value: "repay", label: "Repay" }, { value: "withdraw", label: "Withdraw" }, { value: "close", label: "Close" }]} />
            <label className="block text-[11px] text-fg-3">Position {mode === "open" ? "(empty = open a new position)" : ""}
              <input value={positionId} onChange={(e) => setPositionId(e.target.value.replace(/\D/g, ""))} placeholder={mode === "open" ? "new" : myPositions.length ? `#${myPositions[0]} (from ${network.target} receipts)` : "position #"} className="num mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-2 text-[12px] text-fg" data-testid="position-id" />
            </label>
            {mode === "close" && <p className="text-[11px] text-fg-3">Repays all debt and withdraws all collateral (protocol MIN_I128 sentinel).</p>}
            <LendingExecution network={network} action={action} ready={!!action && !overMax} tokens={tokens} />
          </div>
        </Panel>
      ) : (
        <Panel title="Transaction"><p className="p-3 text-[12px] text-fg-3">Kamino is integrated read-only in this build. Transactions are prepared for Jupiter Lend vaults only; Kamino&apos;s KTX instruction API was verified but is not yet wired to the inspection policy.</p></Panel>
      )}
    </div>
  );
}

function EarnDetail({ m }: { m: EarnMarket }) {
  const network = useLendingTarget();
  const [amt, setAmt] = useState("");
  const [mode, setMode] = useState<"earn-deposit" | "earn-withdraw">("earn-deposit");
  const a = toAtomic(amt, m.asset.decimals);
  const tokens = { [m.asset.mint]: { symbol: m.asset.symbol, decimals: m.asset.decimals }, ...(m.shareToken ? { [m.shareToken.mint]: { symbol: m.shareToken.symbol, decimals: m.asset.decimals } } : {}) };
  return (
    <div className="space-y-3" data-testid="earn-detail">
      <Panel title={`${m.asset.symbol} · ${VENUE[m.venue]} Earn`}>
        <div className="space-y-0.5 p-3">
          <KV k={`Supply rate (${m.rateKind})`} v={pct(m.supplyRate)} />
          <KV k="Rewards" v={m.rewardsRate == null ? "—" : pct(m.rewardsRate)} />
          <KV k="Total" v={pct(m.totalRate)} />
          {m.withdrawableAtomic && m.asset.decimals != null && <KV k="Withdrawable liquidity" v={`${atomicUi(m.withdrawableAtomic, m.asset.decimals)?.toLocaleString()} ${m.asset.symbol}`} />}
          <p className="pt-1 text-[10px] text-fg-3">Source: {m.source}</p>
        </div>
      </Panel>
      {m.venue === "jupiter-lend" ? (
        <Panel title="Transaction">
          <div className="space-y-2 p-3">
            <Segmented label="Operation" value={mode} onChange={setMode} options={[{ value: "earn-deposit", label: "Supply" }, { value: "earn-withdraw", label: "Withdraw" }]} />
            <label className="block text-[11px] text-fg-3">Amount ({m.asset.symbol})<input value={amt} onChange={(e) => setAmt(e.target.value)} inputMode="decimal" className="num mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-2 text-[12px] text-fg" data-testid="earn-amount" /></label>
            <LendingExecution network={network} action={a ? { kind: mode, asset: m.asset.mint, amount: a } : null} ready={!!a} tokens={tokens} />
          </div>
        </Panel>
      ) : <Panel title="Transaction"><p className="p-3 text-[12px] text-fg-3">Kamino is read-only in this build.</p></Panel>}
    </div>
  );
}

function LendingActivity() {
  const address = useWallet().publicKey?.toBase58();
  const receipts = useApp((s) => s.lendingReceipts).filter((r) => address && r.wallet === address);
  if (!receipts.length) return <p className="p-4 text-[12px] text-fg-3">{address ? "No lending receipts saved for this wallet." : "Connect a wallet to see its saved receipts."}</p>;
  return (
    <table className="w-full min-w-[640px] text-[12px]">
      <thead className="sticky top-0 bg-surface text-fg-3"><tr className="border-b border-line"><th className="px-3 py-2 text-left font-medium">When</th><th className="px-3 py-2 text-left font-medium">Operation</th><th className="px-3 py-2 text-left font-medium">Signature</th><th className="px-3 py-2 text-left font-medium">Class</th></tr></thead>
      <tbody>{receipts.map((r) => <tr key={r.signature} className="border-b border-line/70"><td className="num px-3 py-2 text-fg-3">{new Date(r.settledAt).toLocaleString()}</td><td className="px-3 py-2">{r.description}</td><td className="num px-3 py-2" title={r.signature}>{r.signature.slice(0, 10)}…</td><td className="px-3 py-2"><Badge tone="warn">{r.classification}</Badge></td></tr>)}</tbody>
    </table>
  );
}
