"use client";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Dec } from "@axior/financial-engine";
import { spotMarketOrder } from "@axior/paper-trading";
import { benchmarkFor, buildReport, describeCondition, explainBacktest, planDemoOrders, presets, runBacktest, type Bar, type BacktestResult, type Metrics, type RebalanceStrategy, type Report, type Comparator, type Condition, type Indicator, type Strategy } from "@axior/strategy";
import { api } from "@/lib/api";
import { TRADABLE, DEMO_ASSUMPTIONS } from "@/lib/assets";
import { useTradablePrices } from "@/lib/hooks";
import { fmtUsd } from "@/lib/format";
import { useApp } from "@/store/app";
import { useLastBacktest } from "@/store/strategy";
import { Badge, ErrorNote, Panel, Segmented, SourceTag } from "@/components/ui";

type Run = { r: BacktestResult; bench: BacktestResult; rep: Report } | { error: string };
type Hist = { days: number; series: Record<string, { bars: Bar[]; missingDays: number }> };
const ASSETS = TRADABLE.filter((a) => a.coingeckoId);
const sym = (id: string) => ASSETS.find((a) => a.id === id)?.symbol ?? id;
const pct = (v: number | null | undefined, dp = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${(v * 100).toFixed(dp)}%`);
const cid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

const IND_KINDS: { value: Indicator["kind"]; label: string }[] = [
  { value: "price", label: "Price" }, { value: "sma", label: "SMA" }, { value: "ema", label: "EMA" }, { value: "rsi", label: "RSI" },
  { value: "bbUpper", label: "BB upper" }, { value: "bbLower", label: "BB lower" }, { value: "const", label: "Value" },
];
function withKind(kind: Indicator["kind"], prev: Indicator): Indicator {
  const period = "period" in prev ? prev.period : 20;
  if (kind === "price") return { kind };
  if (kind === "const") return { kind, value: "value" in prev ? prev.value : 50 };
  if (kind === "bbUpper" || kind === "bbLower") return { kind, period, mult: "mult" in prev ? prev.mult : 2 };
  return { kind, period };
}
const field = "num h-7 rounded border border-line bg-surface px-1.5 text-[12px] text-fg";

function IndicatorInput({ v, onChange, label }: { v: Indicator; onChange: (i: Indicator) => void; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <select aria-label={`${label} indicator`} className={field} value={v.kind} onChange={(e) => onChange(withKind(e.target.value as Indicator["kind"], v))}>
        {IND_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
      </select>
      {"period" in v && <input aria-label={`${label} period`} className={`${field} w-12`} value={v.period} onChange={(e) => onChange({ ...v, period: Math.max(1, Math.min(200, Number(e.target.value) || 1)) })} />}
      {v.kind === "const" && <input aria-label={`${label} value`} className={`${field} w-14`} value={v.value} onChange={(e) => onChange({ ...v, value: Number(e.target.value) || 0 })} />}
    </span>
  );
}

function Rules({ title, rules, onChange, testid }: { title: string; rules: Condition[]; onChange: (r: Condition[]) => void; testid: string }) {
  return (
    <div data-testid={testid}>
      <div className="mb-1 flex items-center justify-between text-[11px] text-fg-3"><span>{title} (all must hold)</span><button className="text-brand-fg" onClick={() => onChange([...rules, { left: { kind: "price" }, cmp: "gt", right: { kind: "sma", period: 50 } }])}>+ condition</button></div>
      <div className="space-y-1">
        {rules.map((c, k) => (
          <div key={k} className="flex flex-wrap items-center gap-1">
            <IndicatorInput label={`${title} ${k + 1} left`} v={c.left} onChange={(left) => onChange(rules.map((x, j) => (j === k ? { ...x, left } : x)))} />
            <select aria-label={`${title} ${k + 1} comparator`} className={field} value={c.cmp} onChange={(e) => onChange(rules.map((x, j) => (j === k ? { ...x, cmp: e.target.value as Comparator } : x)))}>
              <option value="gt">&gt;</option><option value="lt">&lt;</option><option value="crossAbove">crosses above</option><option value="crossBelow">crosses below</option>
            </select>
            <IndicatorInput label={`${title} ${k + 1} right`} v={c.right} onChange={(right) => onChange(rules.map((x, j) => (j === k ? { ...x, right } : x)))} />
            <button aria-label="Remove condition" className="px-1 text-fg-3 hover:text-neg" onClick={() => onChange(rules.filter((_, j) => j !== k))}>×</button>
          </div>
        ))}
        {rules.length === 0 && <p className="text-[11px] text-fg-3">No conditions: this side never triggers.</p>}
      </div>
    </div>
  );
}

/** Equity vs benchmark with fill markers and a replay cursor. Plain SVG, no decoration. */
function EquityChart({ r, bench, cursor }: { r: BacktestResult; bench: BacktestResult; cursor: number }) {
  const W = 760, H = 220, P = 6;
  const a = r.equity.map((e) => Number(e.equity)), b = bench.equity.map((e) => Number(e.equity));
  const lo = Math.min(...a, ...b), hi = Math.max(...a, ...b);
  const x = (i: number) => P + (i / Math.max(1, a.length - 1)) * (W - 2 * P);
  const y = (v: number) => H - P - ((v - lo) / (hi - lo || 1)) * (H - 2 * P);
  const path = (s: number[], n: number) => s.slice(0, n + 1).map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-[220px] w-full" role="img" aria-label="Equity curve versus buy-and-hold benchmark" data-testid="equity-chart">
      <path d={path(b, b.length - 1)} fill="none" stroke="var(--color-fg-3, #888)" strokeWidth="1" strokeDasharray="3 3" />
      <path d={path(a, cursor)} fill="none" stroke="var(--color-brand, #6d5dfc)" strokeWidth="1.6" />
      {r.fills.filter((f) => f.bar <= cursor).map((f, k) => <circle key={k} cx={x(f.bar)} cy={y(a[f.bar]!)} r="2.4" fill={f.side === "BUY" ? "var(--color-pos, #16a34a)" : "var(--color-neg, #dc2626)"} />)}
      <line x1={x(cursor)} x2={x(cursor)} y1={P} y2={H - P} stroke="currentColor" strokeOpacity="0.25" />
    </svg>
  );
}

export function StrategyLab() {
  const [kind, setKind] = useState<"trend" | "meanReversion" | "bollinger" | "dca" | "rebalance">("trend");
  const [asset, setAsset] = useState("sol");
  const [basket, setBasket] = useState<string[]>(["sol", "jup"]);
  const [strategy, setStrategy] = useState<Strategy>(() => presets("sol", [])["trend"]!);
  const [days, setDays] = useState<180 | 365>(365);
  const [cash, setCash] = useState("10000");
  const [feeBps, setFeeBps] = useState(DEMO_ASSUMPTIONS.spotFeeBps as number);
  const [slipBps, setSlipBps] = useState(DEMO_ASSUMPTIONS.spotSlippageBps as number);
  const [cursor, setCursor] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const pick = (k: typeof kind, a = asset, bk = basket) => {
    setKind(k);
    const p = presets(a, bk.filter((x) => x !== a));
    setStrategy(k === "rebalance" ? { ...(p.rebalance as RebalanceStrategy), weights: Object.fromEntries(bk.map((x) => [x, Math.floor((0.9 / bk.length) * 1e4) / 1e4])) } : p[k]!);
    setCursor(null);
  };
  const keys = strategy.kind === "rebalance" ? Object.keys(strategy.weights) : [strategy.asset];
  const cgIds = keys.map((k) => ASSETS.find((a) => a.id === k)?.coingeckoId).filter(Boolean) as string[];
  const hist = useQuery({ queryKey: ["strategy-history", cgIds.join(","), days], queryFn: () => api<Hist>(`/api/v1/strategy/history?ids=${cgIds.join(",")}&days=${days}`), enabled: cgIds.length > 0, staleTime: 600_000 });

  const run = useMemo((): Run | null => {
    if (!hist.data) return null;
    try {
      const series = Object.fromEntries(keys.map((k) => [k, hist.data!.data.series[ASSETS.find((a) => a.id === k)!.coingeckoId!]?.bars ?? []]));
      const input = { strategy, series, initialCash: /^\d+(\.\d+)?$/.test(cash) ? cash : "0", costs: { feeBps, slippageBps: slipBps } };
      const r = runBacktest(input);
      const bench = benchmarkFor(input);
      return { r, bench, rep: buildReport(r, bench) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [hist.data, strategy, cash, feeBps, slipBps, keys.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  const prices = useTradablePrices();
  const demo = useApp((s) => s.demo);
  const updateDemo = useApp((s) => s.updateDemo);
  const ensureDemo = useApp((s) => s.ensureDemo);
  useEffect(() => { ensureDemo(); }, [ensureDemo]);
  const marks = Object.fromEntries(keys.map((k) => [k, prices.data?.data[ASSETS.find((a) => a.id === k)!.coingeckoId!]?.usd ?? undefined]));
  let plan: ReturnType<typeof planDemoOrders> = [];
  let planErr: string | null = null;
  if (run && "r" in run && demo) {
    try { plan = planDemoOrders(run.r.pendingSignal, Object.fromEntries(keys.map((k) => [k, demo.spot[k] ? Dec.from(demo.spot[k]!.quantity).sub(Dec.from(demo.spot[k]!.reservedQty)).toString() : "0"])), demo.cash, marks, DEMO_ASSUMPTIONS.spotFeeBps, DEMO_ASSUMPTIONS.spotSlippageBps); }
    catch (e) { planErr = (e as Error).message; }
  }
  const execute = () => {
    try {
      updateDemo((a) => plan.reduce((acc, o) => spotMarketOrder(acc, { clientOrderId: cid(), side: o.side, assetId: o.asset, symbol: sym(o.asset), quantity: o.quantity, tick: { assetId: o.asset, price: String(marks[o.asset]), observedAt: Date.now(), source: "coingecko:simple/price" }, feeBps: DEMO_ASSUMPTIONS.spotFeeBps, slippageBps: DEMO_ASSUMPTIONS.spotSlippageBps }, Date.now()), a));
      setMsg({ ok: true, text: `Executed ${plan.length} demo order${plan.length === 1 ? "" : "s"} for “${strategy.name}”` });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  const ok = run && "r" in run ? run : null;
  const explanation = useMemo(() => {
    if (!ok || !hist.data) return null;
    const missing = keys.reduce((n, k) => n + (hist.data!.data.series[ASSETS.find((a) => a.id === k)!.coingeckoId!]?.missingDays ?? 0), 0);
    return explainBacktest({ strategy, report: ok.rep, costs: ok.r.costs, initialCash: ok.r.initialCash, days, missingDays: missing, symbol: sym });
  }, [ok, hist.data, strategy, days]); // eslint-disable-line react-hooks/exhaustive-deps
  const publish = useLastBacktest((x) => x.set);
  useEffect(() => { if (explanation && ok) publish({ name: strategy.name, period: { from: day(ok.r.bars[0]!.t), to: day(ok.r.bars.at(-1)!.t) }, explanation, at: Date.now() }); }, [explanation]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = ok ? Math.min(cursor ?? ok.r.equity.length - 1, ok.r.equity.length - 1) : 0;
  const pt = ok?.r.equity[cur];
  const seriesMeta = hist.data ? Object.values(hist.data.data.series) : [];

  return (
    <div className="grid gap-3 lg:grid-cols-[360px_minmax(0,1fr)]">
      <Panel title="Strategy" actions={<Badge tone="mint">Backtest · CoinGecko daily</Badge>}>
        <div className="space-y-3 p-3 text-[12px]" data-testid="strategy-builder">
          <Segmented label="Strategy type" value={kind} onChange={(k) => pick(k)} options={[{ value: "trend", label: "Trend" }, { value: "meanReversion", label: "RSI" }, { value: "bollinger", label: "Bands" }, { value: "dca", label: "DCA" }, { value: "rebalance", label: "Rebalance" }]} />
          {strategy.kind !== "rebalance" ? (
            <label className="block text-[11px] text-fg-3">Asset
              <select aria-label="Strategy asset" className={`${field} mt-0.5 w-full`} value={asset} onChange={(e) => { setAsset(e.target.value); setStrategy({ ...strategy, asset: e.target.value } as Strategy); }}>
                {ASSETS.map((a) => <option key={a.id} value={a.id}>{a.symbol} · {a.name}</option>)}
              </select>
            </label>
          ) : (
            <div className="space-y-1" data-testid="rebalance-weights">
              <div className="text-[11px] text-fg-3">Target weights (rest stays in USDC)</div>
              {Object.entries(strategy.weights).map(([a, w]) => (
                <div key={a} className="flex items-center gap-2"><span className="w-16">{sym(a)}</span><input aria-label={`${sym(a)} weight %`} className={`${field} w-16`} value={Math.round(w * 1000) / 10} onChange={(e) => setStrategy({ ...strategy, weights: { ...strategy.weights, [a]: Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100 } })} /><span className="text-fg-3">%</span>
                  <button className="text-fg-3 hover:text-neg" aria-label={`Remove ${sym(a)}`} onClick={() => { const nb = basket.filter((x) => x !== a); setBasket(nb); const { [a]: _, ...rest } = strategy.weights; setStrategy({ ...strategy, weights: rest }); }}>×</button></div>
              ))}
              {Object.keys(strategy.weights).length < 4 && (
                <select aria-label="Add asset" className={field} value="" onChange={(e) => { if (!e.target.value) return; setBasket([...basket, e.target.value]); setStrategy({ ...strategy, weights: { ...strategy.weights, [e.target.value]: 0.1 } }); }}>
                  <option value="">+ add asset</option>
                  {ASSETS.filter((a) => !(a.id in strategy.weights)).map((a) => <option key={a.id} value={a.id}>{a.symbol}</option>)}
                </select>
              )}
              <div className="flex gap-2">
                <label className="text-[11px] text-fg-3">Every (days)<input aria-label="Rebalance every" className={`${field} ml-1 w-12`} value={strategy.everyBars} onChange={(e) => setStrategy({ ...strategy, everyBars: Math.max(1, Number(e.target.value) || 1) })} /></label>
                <label className="text-[11px] text-fg-3">Drift band (bps)<input aria-label="Drift band" className={`${field} ml-1 w-14`} value={strategy.driftBandBps ?? 0} onChange={(e) => setStrategy({ ...strategy, driftBandBps: Math.max(0, Number(e.target.value) || 0) })} /></label>
              </div>
            </div>
          )}
          {strategy.kind === "rules" && (
            <>
              <Rules title="Entry" testid="entry-rules" rules={strategy.entry} onChange={(entry) => setStrategy({ ...strategy, entry })} />
              <Rules title="Exit" testid="exit-rules" rules={strategy.exit} onChange={(exit) => setStrategy({ ...strategy, exit })} />
              <label className="text-[11px] text-fg-3">Allocation on entry (%)<input aria-label="Allocation" className={`${field} ml-1 w-14`} value={Math.round(strategy.allocation * 100)} onChange={(e) => setStrategy({ ...strategy, allocation: Math.max(1, Math.min(100, Number(e.target.value) || 1)) / 100 })} /></label>
            </>
          )}
          {strategy.kind === "dca" && (
            <div className="flex gap-2">
              <label className="text-[11px] text-fg-3">Buy (USD)<input aria-label="DCA amount" className={`${field} ml-1 w-16`} value={strategy.amountUsd} onChange={(e) => /^\d*\.?\d*$/.test(e.target.value) && setStrategy({ ...strategy, amountUsd: e.target.value || "0" })} /></label>
              <label className="text-[11px] text-fg-3">every (days)<input aria-label="DCA every" className={`${field} ml-1 w-12`} value={strategy.everyBars} onChange={(e) => setStrategy({ ...strategy, everyBars: Math.max(1, Number(e.target.value) || 1) })} /></label>
            </div>
          )}
          <div className="grid grid-cols-3 gap-2 border-t border-line pt-2">
            <label className="text-[11px] text-fg-3">Start cash<input aria-label="Initial cash" className={`${field} mt-0.5 w-full`} value={cash} onChange={(e) => setCash(e.target.value)} /></label>
            <label className="text-[11px] text-fg-3">Fee (bps)<input aria-label="Fee bps" className={`${field} mt-0.5 w-full`} value={feeBps} onChange={(e) => setFeeBps(Math.max(0, Math.round(Number(e.target.value) || 0)))} /></label>
            <label className="text-[11px] text-fg-3">Slippage (bps)<input aria-label="Slippage bps" className={`${field} mt-0.5 w-full`} value={slipBps} onChange={(e) => setSlipBps(Math.max(0, Math.round(Number(e.target.value) || 0)))} /></label>
          </div>
          <Segmented label="History" value={days} onChange={(d) => { setDays(d); setCursor(null); }} options={[{ value: 180, label: "180 days" }, { value: 365, label: "365 days" }]} />
          <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-fg-3">
            <li>Signals use closes up to the decision day only; orders fill at the <em>next</em> day’s close.</li>
            <li>Every fill pays the fee and slippage above; buys never exceed cash.</li>
            <li>Funding strategies: see the Hyperliquid funding-carry backtest below (CoinGecko serves current funding only, with no history or interval).</li>
          </ul>
        </div>
      </Panel>

      <div className="min-w-0 space-y-3">
        <Panel title={strategy.name} actions={hist.data ? <SourceTag source={hist.data.meta.source} fetchedAt={hist.data.meta.fetchedAt} cacheStatus={hist.data.meta.cacheStatus} /> : null}>
          <div className="p-3" data-testid="backtest-result">
            {hist.error && <ErrorNote error={hist.error} />}
            {hist.isLoading && <p className="text-[12px] text-fg-3">Loading CoinGecko history…</p>}
            {run && "error" in run && <p className="text-[12px] text-neg" role="alert">{run.error}</p>}
            {ok && pt && (
              <>
                <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-fg-3">
                  <span><span className="inline-block h-0.5 w-3 bg-brand align-middle" /> Strategy</span>
                  <span><span className="inline-block w-3 border-t border-dashed border-fg-3 align-middle" /> Buy &amp; hold (same costs)</span>
                  <span>{day(ok.r.bars[0]!.t)} → {day(ok.r.bars.at(-1)!.t)} · {ok.r.bars.length} daily bars{ok.r.warmupBars ? ` · warm-up ${ok.r.warmupBars}` : ""}{seriesMeta.some((s) => s.missingDays) ? ` · ${seriesMeta.reduce((n, s) => n + s.missingDays, 0)} missing days (not interpolated)` : ""}</span>
                </div>
                <EquityChart r={ok.r} bench={ok.bench} cursor={cur} />
                <div className="mt-2 flex items-center gap-3 text-[12px]" data-testid="replay">
                  <label className="text-[11px] text-fg-3" htmlFor="replay">Replay</label>
                  <input id="replay" type="range" min={0} max={ok.r.equity.length - 1} value={cur} onChange={(e) => setCursor(Number(e.target.value))} className="flex-1 accent-[var(--color-brand)]" />
                  <span className="num shrink-0 whitespace-nowrap text-right text-[11px]" data-testid="replay-state">{day(pt.t)} · equity {fmtUsd(Number(pt.equity))} · cash {fmtUsd(Number(pt.cash))}{Object.entries(pt.holdings).filter(([, q]) => Number(q) > 0).map(([a, q]) => ` · ${Number(q).toFixed(4)} ${sym(a)}`).join("")}</span>
                </div>
              </>
            )}
          </div>
        </Panel>

        {ok && (
          <div className="grid gap-3 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
            <Panel title="Report" actions={<button className="text-[11px] text-brand-fg" onClick={() => { const blob = new Blob([JSON.stringify({ strategy, costs: ok.r.costs, period: { from: day(ok.r.bars[0]!.t), to: day(ok.r.bars.at(-1)!.t) }, source: hist.data?.meta, report: ok.rep, fills: ok.r.fills }, null, 2)], { type: "application/json" }); const u = URL.createObjectURL(blob); const l = document.createElement("a"); l.href = u; l.download = `axior-backtest-${Date.now()}.json`; l.click(); URL.revokeObjectURL(u); }}>Download JSON</button>}>
              <table className="w-full text-[12px]" data-testid="report-table">
                <thead className="text-[11px] text-fg-3"><tr><th className="px-3 py-1.5 text-left font-medium">Metric</th><th className="text-right font-medium">Full</th><th className="text-right font-medium">In-sample</th><th className="text-right font-medium">Out-of-sample</th><th className="px-3 text-right font-medium">Buy &amp; hold</th></tr></thead>
                <tbody className="num">
                  {([
                    ["Total return", (m) => pct(m.totalReturn)],
                    ["CAGR", (m) => pct(m.cagr)],
                    ["Max drawdown", (m) => pct(-m.maxDrawdown)],
                    ["Volatility (ann.)", (m) => pct(m.annualVolatility, 1).replace("+", "")],
                    ["Sharpe (rf 0)", (m) => (m.sharpe == null ? "—" : m.sharpe.toFixed(2))],
                    ["Exposure", (m) => `${(m.exposure * 100).toFixed(0)}%`],
                    ["End equity", (m) => fmtUsd(Number(m.endEquity))],
                  ] as [string, (m: Metrics) => string][]).map(([label, f]) => (
                    <tr key={label} className="border-t border-line/70"><td className="px-3 py-1 font-sans text-fg-2">{label}</td><td className="text-right">{f(ok.rep.full)}</td><td className="text-right">{f(ok.rep.inSample)}</td><td className="text-right">{f(ok.rep.outOfSample)}</td><td className="px-3 text-right text-fg-3">{f(ok.rep.benchmark)}</td></tr>
                  ))}
                </tbody>
              </table>
              <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 border-t border-line px-3 py-2 text-[11px] text-fg-3 sm:grid-cols-4">
                <span>Fills <b className="num text-fg">{ok.rep.fills}</b></span>
                <span>Fees <b className="num text-fg" data-testid="report-fees">{fmtUsd(Number(ok.rep.totals.fees))}</b></span>
                <span>Slippage <b className="num text-fg">{fmtUsd(Number(ok.rep.totals.slippage))}</b></span>
                <span>Turnover <b className="num text-fg">{fmtUsd(Number(ok.rep.totals.turnover), { compact: true })}</b></span>
                {strategy.kind === "rules" && <><span>Round trips <b className="num text-fg">{ok.rep.trades.trades}</b></span><span>Win rate <b className="num text-fg">{ok.rep.trades.winRate ? `${(Number(ok.rep.trades.winRate) * 100).toFixed(0)}%` : "—"}</b></span></>}
              </div>
              <p className="border-t border-line px-3 py-2 text-[11px] text-fg-3">The split is chronological: the out-of-sample window starts {day(ok.r.bars[ok.rep.splitBar]!.t)}. Parameters are not optimized. A past result is not a forecast.</p>
            </Panel>

            <Panel title="Run on demo account" actions={<Badge tone="mint">Paper · confirm each run</Badge>}>
              <div className="space-y-2 p-3 text-[12px]" data-testid="strategy-demo">
                <p className="text-fg-3">Latest signal (decided on the {day(ok.r.bars.at(-1)!.t)} close): <b className="text-fg" data-testid="pending-signal">{ok.r.pendingSignal ? `${ok.r.pendingSignal.kind === "enter" ? "Enter" : ok.r.pendingSignal.kind === "exit" ? "Exit" : ok.r.pendingSignal.kind === "buyUsd" ? "Scheduled buy" : "Rebalance"} · ${ok.r.pendingSignal.reason}` : "No action"}</b></p>
                {planErr && <p className="text-neg">{planErr}</p>}
                {plan.length > 0 ? (
                  <>
                    <table className="w-full text-[11px]"><tbody>{plan.map((o, k) => <tr key={k} className="border-t border-line/70"><td className={`py-1 ${o.side === "BUY" ? "text-pos" : "text-neg"}`}>{o.side}</td><td>{sym(o.asset)}</td><td className="num text-right">{o.quantity}</td><td className="num text-right">≈ {fmtUsd(Number(o.estUsd))}</td></tr>)}</tbody></table>
                    <button data-testid="strategy-demo-run" onClick={execute} className="h-8 w-full rounded-md bg-brand font-semibold text-white">Execute in demo account</button>
                  </>
                ) : !planErr && <p className="text-fg-3">Nothing to execute for the demo account right now.</p>}
                {msg && <p className={msg.ok ? "text-pos" : "text-neg"} role="status">{msg.text}</p>}
                <p className="text-[11px] text-fg-3">Runs once, when you click, at the current CoinGecko price with demo fees. Nothing runs on a schedule, and nothing touches a wallet.</p>
              </div>
            </Panel>
          </div>
        )}

        {ok && ok.r.fills.length > 0 && (
          <Panel title={`Fills (${ok.r.fills.length})`}>
            <div className="max-h-[260px] overflow-auto">
              <table className="w-full text-[11px]" data-testid="fills-table">
                <thead className="sticky top-0 bg-surface text-fg-3"><tr><th className="px-3 py-1 text-left font-medium">Filled</th><th className="text-left font-medium">Side</th><th className="text-left font-medium">Asset</th><th className="text-right font-medium">Qty</th><th className="text-right font-medium">Close</th><th className="text-right font-medium">Fill</th><th className="text-right font-medium">Fee</th><th className="px-3 text-left font-medium">Why</th></tr></thead>
                <tbody className="num">
                  {ok.r.fills.map((f, k) => (
                    <tr key={k} className="cursor-pointer border-t border-line/70 hover:bg-hover" onClick={() => setCursor(f.bar)}>
                      <td className="px-3 py-1">{day(f.t)}</td><td className={f.side === "BUY" ? "text-pos" : "text-neg"}>{f.side}</td><td>{sym(f.asset)}</td>
                      <td className="text-right">{Number(f.quantity).toFixed(4)}</td><td className="text-right">{fmtUsd(Number(f.referencePrice))}</td><td className="text-right">{fmtUsd(Number(f.fillPrice))}</td><td className="text-right">{fmtUsd(Number(f.fee), { dp: 2 })}</td>
                      <td className="px-3 font-sans text-fg-3">{f.reason}{strategy.kind === "rules" ? ` (decided ${day(ok.r.bars[f.decidedAt]!.t)})` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
        {explanation && (
          <Panel title="Explain this backtest" actions={<Badge>Deterministic · no advice</Badge>}>
            <div className="space-y-2 p-3 text-[12px]" data-testid="strategy-explain">
              {[["What it does", explanation.rules], ["What happened", explanation.results], ["Read with care", explanation.cautions]].map(([h, ls]) => (
                <div key={h as string}><p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-fg-3">{h as string}</p><ul className="list-disc space-y-0.5 pl-4 text-fg-2">{(ls as string[]).map((l) => <li key={l}>{l}</li>)}</ul></div>
              ))}
              <p className="text-[11px] text-fg-3">{explanation.method}</p>
            </div>
          </Panel>
        )}
        {strategy.kind === "rules" && <p className="text-[11px] text-fg-3" data-testid="rules-summary">Entry: {strategy.entry.map(describeCondition).join(" AND ") || "—"} · Exit: {strategy.exit.map(describeCondition).join(" AND ") || "—"}</p>}
      </div>
    </div>
  );
}
