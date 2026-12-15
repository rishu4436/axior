"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Anchor,
  Bell,
  ChartCandlestick,
  ChartLine,
  ChartNoAxesCombined,
  ChevronDown,
  Crosshair,
  Maximize2,
  Minimize2,
  Minus,
  PencilLine,
  RefreshCw,
  RotateCcw,
  Ruler,
  SlidersHorizontal,
  Square,
  Trash2,
  TrendingUp,
  Type,
  Undo2,
  X,
} from "lucide-react";
import type { Fill, PerpPosition } from "@axior/paper-trading";
import { api } from "@/lib/api";
import { useNow } from "@/lib/hooks";
import { bars, isBar, changeAt, type Bar } from "@/lib/chart-bars";
import { tradable } from "@/lib/assets";
import { fmtUsd, fmtPct, ago } from "@/lib/format";
import { PlanTrigger, PlanReview, usePlanReview } from "../babygecko/PlanReview";
import { chartUrl, useActiveChart, type ChartPlanAction } from "@/components/babygecko/data";
import { useApp, type Workspace } from "@/store/app";
import { useWorkspaceCtx } from "@/store/workspace";
import { Segmented, SourceTag } from "@/components/ui";
import { AxiorLoader } from "@/components/Brand";
import { ChartCanvas, type Feed, type Surface } from "./ChartCanvas";
import { projection, readDrawings, tools, useChartTicket, type Drawing, type Plan, type Point, type Tool } from "./chart-model";

const icons = {
  line: Minus,
  trend: TrendingUp,
  zone: Square,
  fib: ChartNoAxesCombined,
  measure: Ruler,
  note: Type,
  anchor: Anchor,
  alert: Bell,
};
const studies: [keyof Workspace["indicators"], string, string][] = [
  ["volume", "Volume", "USD per candle"],
  ["vwap", "VWAP", "UTC session · estimated from candle turnover"],
  ["profile", "Volume profile", "Visible USD volume grouped by closing price"],
  ["levels", "Key levels", "Prior UTC day and week, session open and 20-bar extremes when covered"],
  ["sma20", "SMA 20", "Simple moving average"],
  ["ema9", "EMA 9", "Fast trend"],
  ["ema20", "EMA 20", "Short trend"],
  ["ema50", "EMA 50", "Medium trend"],
  ["ema200", "EMA 200", "Long trend"],
  ["bb", "BB 20,2", "Bollinger bands"],
  ["atr", "ATR 14", "Average true range in USD"],
  ["rsi", "RSI 14", "Relative strength index"],
  ["macd", "MACD 12,26,9", "Momentum and signal"],
];
const colors: Record<string, string> = {
  sma20: "#e9b44c",
  ema9: "#60a5fa",
  ema20: "#c084fc",
  ema50: "var(--mint)",
  ema200: "#f9736c",
  vwap: "#38bdf8",
  rsi: "#a78bfa",
  bb: "#8b95a7",
  macd: "var(--brand-fg)",
};
const periods = Object.keys(bars) as Bar[];
const barLabel = (bar: Bar) => (bar.endsWith("m") ? bar : bar.toUpperCase());
const times = [
  ["1h", 3600],
  ["6h", 21600],
  ["1d", 86400],
  ["7d", 604800],
  ["30d", 2592000],
  ["All", 0],
] as const;
const candleHint = "Select a candle to place the first point";
const fmtFib = (x: number) => (x >= 1 ? x.toFixed(2) : x.toPrecision(4));

function CandleClock({ end }: { end: number }) {
  const left = end - Math.floor(useNow() / 1000);
  if (left <= 0) return <span>Closed</span>;
  const pad = (n: number) => String(n).padStart(2, "0");
  const hrs = Math.floor(left / 3600);
  return (
    <span className="num" title="Time until the current UTC candle closes. Prices refresh separately.">
      Closes {hrs ? hrs + ":" : ""}
      {pad(Math.floor(left / 60) % 60)}:{pad(left % 60)}
    </span>
  );
}

export function PriceChart({
  coinId,
  assetId,
  fills,
  perps,
  snapshot,
  futures = false,
}: {
  futures?: boolean;
  snapshot?: Feed;
  coinId: string;
  assetId: string;
  fills: Fill[];
  perps: PerpPosition[];
}) {
  const ws = useApp((s) => s.workspace),
    setWs = useApp((s) => s.setWorkspace),
    mode = useApp((s) => s.mode);
  const overlay = useWorkspaceCtx((s) => s.overlays[assetId]);
  const clearOverlay = useWorkspaceCtx((s) => s.clearOverlay);
  const wrapRef = useRef<HTMLDivElement>(null),
    surface = useRef<Surface | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [menu, setMenu] = useState<"indicators" | "feed" | "draw" | "plan" | "gecko" | null>(null);
  const [tool, setTool] = useState<Tool | null>(null),
    [pending, setPending] = useState<Point | null>(null);
  const [note, setNote] = useState(""),
    [notice, setNotice] = useState("");
  const [manual, setManual] = useState<Plan | null>(null);
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const available = !snapshot && !!tradable(assetId);
  const selected = available ? (ws.bar ?? (ws.hourly ? "reference" : "auto")) : "reference";
  const request = selected === "auto" ? "15m" : isBar(selected) ? selected : null;
  const hourly = !!ws.hourly;
  const onchain = useQuery({
    queryKey: ["ohlcv", coinId, request],
    enabled: !!request,
    queryFn: ({ signal }) => api<Feed>("/api/v1/charts/" + coinId + "?bar=" + request, { signal }),
    staleTime: 30_000,
    refetchInterval: (query) => (request?.endsWith("m") ? (query.state.data?.meta.plan === "keyless" ? 60_000 : 30_000) : 120_000),
    retry: false,
  });
  const fallback =
    !!request &&
    (selected === "auto" || request === "1h" || request === "30m" || request === "4h") &&
    (onchain.data?.data.candles.length === 0 || (!onchain.data && !!onchain.error));
  const refHours = fallback ? request === "1h" : hourly;
  const refDays = fallback ? (request === "4h" || refHours ? 7 : 1) : ws.days;
  const reference = useQuery({
    queryKey: ["chart", coinId, refDays, refHours],
    enabled: !snapshot && (!request || fallback),
    queryFn: ({ signal }) => api<Feed>(chartUrl(coinId, refDays, refHours), { signal }),
    refetchInterval: 120_000,
    staleTime: 60_000,
    retry: 1,
  });
  const q = request && !fallback ? onchain : reference,
    data = snapshot ?? q.data?.data;
  const hasVolume = !!data?.candles.some((c) => c.volume != null);
  const last = data?.candles.at(-1);
  const fourHour = data && hasVolume && (data.seconds ?? 0) <= 14400 ? changeAt(data.candles, 14400) : null;
  const interval = data?.granularity ?? request ?? (refHours ? "1h" : refDays === 1 ? "30m" : refDays <= 30 ? "4h" : "4d");
  const planRef = useRef<ChartPlanAction | null>(null);
  const key = ["axior:draw:v1", coinId, data?.pool?.address ?? data?.source ?? "global", interval].join(":");
  const source = data?.pool
    ? (q.data?.meta.source ?? "GeckoTerminal") + " · " + data.pool.dex + " · " + data.pool.name
    : (snapshot?.provider ?? (hasVolume ? "CoinGecko · Solana pool" : "CoinGecko · Global"));
  const stale = snapshot ? !!snapshot.stale : !!q.error || !!q.data?.meta.cacheStatus?.includes("STALE");
  const review = usePlanReview({
    identity: key + ":" + mode,
    data,
    fetchedAt: snapshot ? snapshot.snapshotAt : q.data?.meta.fetchedAt,
    stale, futures,
    source: source + " · " + (snapshot?.label ?? coinId + " · " + interval),
  });
  useEffect(() => {
    if (snapshot || !data || !q.data) return;
    const timeframe = interval === "1d" || interval === "1w" ? interval.toUpperCase() : interval;
    const current = {
      assetId,
      timeframe,
      data,
      planRef,
      preview: { data, stale, futures, capital: review.capital, riskPct: review.riskPct, fetchedAt: q.data.meta.fetchedAt },
      fetchedAt: q.data.meta.fetchedAt,
      endpoint: hasVolume
        ? data.pool
          ? "/networks/solana/pools/{address}/ohlcv"
          : "/onchain/networks/solana/tokens/{address}/ohlcv"
        : refHours
          ? "/coins/{id}/ohlc/range"
          : "/coins/{id}/ohlc",
    };
    useActiveChart.setState({ current });
    return () => {
      if (useActiveChart.getState().current === current) useActiveChart.setState({ current: null });
    };
  }, [data, assetId, interval, q.data, hasVolume, refHours, snapshot, stale, futures, review.capital, review.riskPct]);
  const active = available && request && !fallback ? request : interval;
  const plan = review.analysis ? (review.analysis.plan ?? null) : manual;
  function setPlan(value: Plan | null) {
    if (review.analysis && value) setNotice("Manual edit · BabyGecko rules no longer apply");
    review.clear();
    setManual(value);
    if (menu === "gecko") setMenu(null);
  }
  function generate() {
    setTool(null);
    setPending(null);
    setNotice("");
    setManual(null);
    setMenu("gecko");
    return review.generate();
  }
  useLayoutEffect(() => {
    planRef.current = (explain) =>
      explain && manual
        ? {
            text: "This is a manual plan. BabyGecko did not select these levels. Generate a plan to check the current chart.",
            status: "SUPPORTED",
          }
        : review.chat(explain && review.analysis ? review.analysis : generate());
    return () => {
      planRef.current = null;
    };
  });
  const draft = useChartTicket((s) => s.draft);
  const ticket =
    draft?.assetId === assetId && draft.mode === mode && (!draft.expiresAt || draft.expiresAt > Date.now()) ? draft : null;
  useEffect(() => {
    if (!draft?.expiresAt) return;
    const timer = setTimeout(
      () => {
        if (useChartTicket.getState().draft === draft) useChartTicket.setState({ draft: null });
      },
      Math.max(0, draft.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [draft]);
  const isActive = (k: keyof Workspace["indicators"]) => ws.indicators[k] ?? k === "volume";
  const choose = (bar: Bar) => {
    setMenu(null);
    const native = bar === "1h" || bar === "4h" || bar === "30m";
    setWs({ bar: available ? bar : "reference", hourly: bar === "1h", days: native && bar !== "30m" ? 7 : 1 });
  };
  function store(next: Drawing[]) {
    const list = next.slice(-50);
    setDrawings(list);
    try {
      localStorage.setItem(key, JSON.stringify(list));
    } catch {
      setNotice("Storage full · drawings only available in this tab");
    }
  }
  useEffect(() => {
    setDrawings(readDrawings(key));
    setNotice("");
    setPending(null);
    setTool(null);
    setManual(null);
    review.clear();
    setMenu(null);
  }, [key, mode]);
  const launched = useRef(false);
  useEffect(() => {
    if (snapshot || launched.current || !data || q.isFetching || new URLSearchParams(window.location.search).get("review") !== "plan")
      return;
    launched.current = true;
    generate();
  }, [data, q.isFetching, key, snapshot]);
  useEffect(() => {
    const fs = () => setFullscreen(document.fullscreenElement === wrapRef.current);
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu(null);
        setPending(null);
        setTool(null);
      }
    };
    const outside = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setMenu(null);
    };
    document.addEventListener("fullscreenchange", fs);
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("fullscreenchange", fs);
      document.removeEventListener("keydown", close);
      document.removeEventListener("pointerdown", outside);
    };
  }, []);
  const lastPrice = useRef<{ key: string; value: number } | null>(null);
  useEffect(() => {
    if (!last || q.error || q.data?.meta.cacheStatus?.includes("STALE")) return;
    const prev = lastPrice.current;
    lastPrice.current = { key, value: last.close };
    if (prev?.key !== key || prev.value === last.close) return;
    const hits = drawings.filter((d) => d.kind === "alert" && !d.crossed && (prev.value - d.a.price) * (last.close - d.a.price) <= 0);
    if (hits.length) {
      store(drawings.map((d) => (hits.includes(d) ? { ...d, crossed: true } : d)));
      setNotice("Price crossed " + hits.map((d) => fmtUsd(d.a.price)).join(", "));
    }
  }, [last, key, drawings, q.error, q.data]);
  function activate(kind: Tool | null) {
    setTool(kind === tool ? null : kind);
    setPending(null);
    setNotice("");
    setMenu(null);
  }
  function pick(point: Point) {
    setMenu(null);
    if (!tool) return;
    if (!pending && ["trend", "zone", "measure", "fib"].includes(tool)) {
      setPending(point);
      return;
    }
    const d: Drawing = { kind: tool, a: pending ?? point, b: pending ? point : undefined };
    if (tool === "note") d.text = note.trim() || "Note";
    if (tool === "alert") setNotice("Alert at " + fmtUsd(point.price) + " · active on this chart while open");
    store([...(tool === "anchor" ? drawings.filter((x) => x.kind !== "anchor") : drawings), d]);
    setPending(null);
    setTool(null);
  }
  function startPlan() {
    if (!last) return;
    const entry = ticket?.entry ?? last.close,
      short = ticket?.side === "SELL",
      sign = short ? -1 : 1;
    setPlan({
      entry,
      short,
      stop: +(entry * (1 - sign * 0.01)).toPrecision(7),
      target: +(entry * (1 + sign * 0.02)).toPrecision(7),
      size: ticket ? entry * ticket.qty : 1000,
      fee: 10,
      slip: 10,
    });
    setTool(null);
    setPending(null);
    setMenu(null);
  }
  const result = plan ? projection(plan) : null;
  const toggle = (m: typeof menu) => setMenu((cur) => (cur === m ? null : m));
  const icon = (kind: Tool) => {
    if (snapshot && kind === "alert") return null;
    const Icon = icons[kind];
    return (
      <button
        key={kind}
        title={tools[kind]}
        aria-label={tools[kind]}
        aria-pressed={tool === kind}
        disabled={!last || (kind === "anchor" && !hasVolume)}
        onClick={() => activate(kind)}
      >
        <Icon size={15} />
      </button>
    );
  };
  function zoom(span: number) {
    if (!data || !surface.current || !last) return;
    const ts = surface.current.chart.timeScale();
    const from = span ? data.candles.findIndex((c) => c.time > last.time - span) : 0;
    ts.setVisibleLogicalRange({ from: Math.max(0, from) - 0.5, to: data.candles.length + 2 });
  }
  return (
    <div ref={wrapRef} className="price-chart pro-chart relative flex h-full min-h-[280px] flex-col bg-surface">
      <div className="pro-top">
        {snapshot ? (
          <span className="mx-2 whitespace-nowrap text-brand-fg">{interval} · Snapshot</span>
        ) : (
          <>
            <div className="pro-bars" role="radiogroup" aria-label="Candle interval">
              {periods
                .filter((b) => available || ["30m", "1h", "4h"].includes(b))
                .map((b) => (
                  <button key={b} role="radio" aria-checked={active === b} onClick={() => choose(b)}>
                    {barLabel(b)}
                  </button>
                ))}
            </div>
            <button className="pro-mobile-interval" onClick={() => toggle("feed")}>
              {isBar(interval) ? barLabel(interval) : interval}
              <ChevronDown size={12} />
            </button>
          </>
        )}
        <button
          aria-label="Switch chart style"
          title="Switch chart style"
          onClick={() => setWs({ chartType: ws.chartType === "line" ? "candles" : "line" })}
        >
          {ws.chartType === "line" ? <ChartLine size={16} /> : <ChartCandlestick size={16} />}
        </button>
        <button aria-label="Indicators" aria-expanded={menu === "indicators"} onClick={() => toggle("indicators")}>
          <SlidersHorizontal size={14} />
          <span className="pro-long">Indicators</span>
        </button>
        <button className="pro-mobile-draw" aria-label="Drawing tools" onClick={() => toggle("draw")}>
          <PencilLine size={15} />
        </button>
        <button
          className="pro-plan"
          aria-label="Plan"
          title="Manual plan"
          aria-pressed={!!manual}
          onClick={() => (manual ? toggle("plan") : startPlan())}
          disabled={!last}
        >
          <Crosshair size={14} />
          Manual
        </button>
        <PlanTrigger active={menu === "gecko"} onClick={() => (review.analysis ? toggle("gecko") : generate())} />
        <button
          className="ml-auto"
          aria-label="Zoom to recent candles"
          title="Reset view"
          onClick={() => {
            if (data)
              surface.current?.chart
                .timeScale()
                .setVisibleLogicalRange({ from: Math.max(0, data.candles.length - 65), to: data.candles.length + 3 });
          }}
        >
          <RotateCcw size={14} />
        </button>
        <button
          aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen chart"}
          onClick={() => (fullscreen ? document.exitFullscreen() : wrapRef.current?.requestFullscreen?.())}
        >
          {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
      </div>
      {menu && (
        <div role="region" aria-label="Chart settings" className={"pro-menu" + (menu === "gecko" ? " pro-review" : "")}>
          <div className="flex items-center justify-between mb-2">
            <strong>
              {menu === "gecko" ? (
                <span className="flex items-center gap-2">
                  <img src="/brand/babygecko.svg" width={23} height={23} alt="" />
                  BabyGecko · Plan review
                </span>
              ) : (
                { indicators: "Indicators", draw: "Drawing tools", feed: "Chart data", plan: "Manual plan" }[menu]
              )}
            </strong>
            <button aria-label="Close chart menu" onClick={() => setMenu(null)}>
              <X size={14} />
            </button>
          </div>
          {menu === "gecko" && (
            <PlanReview
              review={review}
              futures={futures}
              assetId={available ? assetId : undefined}
              manual={(p) => {
                setPlan(p);
                setMenu("plan");
              }}
            />
          )}
          {menu === "indicators" && (
            <div role="group" aria-label="Chart studies" className="grid grid-cols-2 gap-1">
              {studies.map(([k, l, hint]) => {
                const disabled =
                  (k === "vwap" && (data?.seconds ?? 86400) >= 86400) ||
                  (!hasVolume && ["volume", "vwap", "profile"].includes(k)) ||
                  (k === "ema200" && (data?.candles.length ?? 0) < 200);
                return (
                  <button
                    key={k}
                    title={disabled ? "Needs on-chain volume or more history" : hint}
                    disabled={disabled}
                    aria-pressed={isActive(k) && !disabled}
                    onClick={() => setWs({ indicators: { ...ws.indicators, [k]: !isActive(k) } })}
                  >
                    {l}
                  </button>
                );
              })}
              <p className="col-span-2 mt-1 text-fg-3 text-[11px]">
                VWAP estimates base volume from typical price. Profile groups turnover by close. RVOL compares the previous 20 bars.
              </p>
            </div>
          )}
          {menu === "feed" && (
            <>
              {available && (
                <>
                  <p className="text-fg-3">Solana · {data?.pool ? data.pool.name + " · " + data.pool.dex : "top pool by mint"}</p>
                  {data?.pool && (
                    <a
                      className="block truncate text-brand-fg"
                      href={"https://www.geckoterminal.com/solana/pools/" + data.pool.address}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {data.pool.address}
                    </a>
                  )}
                  {fallback && <p className="text-warn">{onchain.data?.data.unavailable ?? "Pool feed unavailable"}</p>}
                  <div className="flex flex-wrap gap-1 my-1">
                    {periods.map((b) => (
                      <button key={b} aria-pressed={active === b && hasVolume} onClick={() => choose(b)}>
                        {barLabel(b)}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <p className="text-fg-3">Global OHLC · range / candle</p>
              <div className="flex flex-wrap gap-1 mt-1">
                <button
                  aria-pressed={!hasVolume && refHours}
                  onClick={() => {
                    setWs({ bar: "reference", days: 7, hourly: true });
                    setMenu(null);
                  }}
                >
                  7d / 1h
                </button>
                {([1, 7, 30, 90, 365] as const).map((d) => (
                  <button
                    key={d}
                    aria-pressed={!hasVolume && !refHours && refDays === d}
                    onClick={() => {
                      setWs({ bar: "reference", days: d, hourly: false });
                      setMenu(null);
                    }}
                  >
                    {d}d / {d === 1 ? "30m" : d <= 30 ? "4h" : "4d"}
                  </button>
                ))}
              </div>
            </>
          )}
          {menu === "draw" && (
            <>
              <div className="flex flex-wrap">{(Object.keys(tools) as Tool[]).map(icon)}</div>
              <input
                className="pro-input"
                maxLength={40}
                placeholder="Note text"
                aria-label="Note text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <div className="flex my-1">
                <button disabled={!drawings.length} onClick={() => store(drawings.slice(0, -1))}>
                  <Undo2 size={14} />
                  Undo
                </button>
                <button disabled={!drawings.length} onClick={() => store([])}>
                  <Trash2 size={14} />
                  Clear drawings
                </button>
              </div>
              <p className="text-fg-3">
                Saved per interval in this browser. Alerts check price crossings on refresh while this chart is open.
              </p>
            </>
          )}
          {menu === "plan" && plan && (
            <>
              <Segmented
                label="Plan direction"
                value={plan.short ? "Short" : "Long"}
                options={["Long", "Short"].map((v) => ({ label: v, value: v }))}
                onChange={(v) => {
                  if ((v === "Short") !== plan.short) setPlan({ ...plan, short: v === "Short", stop: plan.target, target: plan.stop });
                }}
              />
              <div className="mt-2 grid grid-cols-2 gap-2">
                {(
                  [
                    ["entry", "Entry"],
                    ["size", "Size · USD"],
                    ["stop", "Stop"],
                    ["target", "Target"],
                    ["fee", "Fee / side · bps"],
                    ["slip", "Exit slip · bps"],
                  ] as const
                ).map(([k, l]) => (
                  <label key={k}>
                    {l}
                    <input
                      className="pro-input"
                      type="number"
                      min={0}
                      step="any"
                      value={plan[k] || ""}
                      onChange={(e) => setPlan({ ...plan, [k]: Number(e.target.value) })}
                    />
                  </label>
                ))}
              </div>
              <p className="mt-2 text-fg-3">
                Independent snapshot · no orders placed. Entry includes any quoted impact. Excludes network and borrowing costs.
              </p>
              {result && (
                <p>
                  Break-even {fmtUsd(result.breakeven)} · Exit cost at target {fmtUsd(result.exitCost)}
                </p>
              )}
              <button onClick={startPlan}>Reset from {ticket ? "ticket" : "chart"}</button>
            </>
          )}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="pro-rail">
          {(["line", "trend", "zone", "fib", "measure", "anchor", "alert"] as Tool[]).map(icon)}
          <button aria-label="More drawing tools" title="Notes and drawings" onClick={() => toggle("draw")}>
            <PencilLine size={15} />
          </button>
          <button
            aria-label="Undo drawing"
            disabled={!drawings.length}
            title="Undo drawing"
            onClick={() => store(drawings.slice(0, -1))}
          >
            <Undo2 size={14} />
          </button>
        </div>
        <div className="relative flex min-w-0 flex-1 flex-col">
          {last && data ? (
            <ChartCanvas
              key={key}
              data={data}
              assetId={assetId}
              fills={fills}
              perps={perps}
              surface={surface}
              drawings={drawings}
              pending={pending}
              pick={pick}
              plan={plan}
              updatePlan={setPlan}
              ticket={ticket}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-5 text-center text-xs text-fg-3">
              {q.isLoading ? (
                <AxiorLoader variant="mark" size={32} />
              ) : (
                <>
                  <p data-testid="chart-unavailable">{data?.unavailable ?? q.error?.message ?? "Candle history unavailable"}</p>
                  <div className="flex gap-2">
                    <button onClick={() => q.refetch()}>
                      <RefreshCw size={13} />
                      Retry
                    </button>
                    <button
                      className="text-brand-fg"
                      onClick={() => {
                        setWs({ days: 1, hourly: false, bar: "reference" });
                        setMenu(null);
                      }}
                    >
                      Use global 30m
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          {(last || data?.unavailable || q.error) && (
            <div className="pro-legend">
              {!last && <span className="text-fg-3">Selected studies · waiting for data</span>}
              {menu !== "indicators" &&
                studies
                  .filter(
                    ([k]) =>
                      isActive(k) &&
                      !(k === "vwap" && (data?.seconds ?? 86400) >= 86400) &&
                      k !== "volume" &&
                      (hasVolume || !["profile", "vwap"].includes(k)),
                  )
                  .map(([k, l, h]) => (
                    <button
                      aria-pressed="true"
                      key={k}
                      title={h + " · Click to hide"}
                      onClick={() => setWs({ indicators: { ...ws.indicators, [k]: false } })}
                    >
                      <i style={{ background: colors[k] ?? "var(--text-3)" }} />
                      {l}
                    </button>
                  ))}
              {ticket && (
                <span className="text-[#60a5fa]">
                  {ticket.label} {fmtUsd(ticket.entry)}
                </span>
              )}
            </div>
          )}
          {overlay && (overlay.zones.length > 0 || overlay.fib) && (
            <div data-testid="chart-bg-overlay" className="pro-banner">
              {overlay.zones.length > 0 && (
                <span>
                  BabyGecko zones · {[...new Set(overlay.zones.map((z) => z.timeframe ?? "1D"))].join(" + ")} levels engine ·{" "}
                  {overlay.zones.filter((z) => z.kind === "support").length} support /{" "}
                  {overlay.zones.filter((z) => z.kind === "resistance").length} resistance
                </span>
              )}
              {overlay.fib && (
                <span data-testid="chart-bg-fib">
                  Fibonacci · {overlay.fib.timeframe} candles · {overlay.fib.direction === "UP" ? "up-swing" : "down-swing"}{" "}
                  {fmtFib(overlay.fib.low.price)} → {fmtFib(overlay.fib.high.price)}
                </span>
              )}
              <button data-testid="chart-bg-overlay-clear" onClick={() => clearOverlay(assetId)}>
                Clear
              </button>
            </div>
          )}
          {(tool || notice) && (
            <div className="pro-banner" role="status">
              {tool ? (
                <>
                  {tools[tool]} ·{" "}
                  {pending ? "Select end point" : ["trend", "zone", "fib", "measure"].includes(tool) ? candleHint : "Select a candle"}
                  {tool === "note" && (
                    <input
                      aria-label="Drawing text"
                      className="w-28 bg-bg px-1"
                      placeholder="Note"
                      value={note}
                      maxLength={40}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  )}
                </>
              ) : (
                notice
              )}
              <button aria-label="Cancel drawing" onClick={() => activate(null)}>
                <X size={13} />
              </button>
            </div>
          )}
        </div>
      </div>
      {review.analysis && !plan && (
        <div className="pro-summary" aria-live="polite">
          <button onClick={() => toggle("gecko")} className="text-warn">
            BabyGecko · {review.analysis.state === "unavailable" ? "Data unavailable" : review.analysis.headline} · Why?
          </button>
          <button
            aria-label="Close review"
            className="ml-auto"
            onClick={() => {
              setPlan(null);
              setMenu(null);
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}
      {plan && (
        <div className="pro-summary" aria-live="polite">
          {review.analysis && (
            <button onClick={() => toggle("gecko")} className="text-brand-fg">
              Why?
            </button>
          )}
          <button
            onClick={() => toggle(review.analysis ? "gecko" : "plan")}
            title={review.analysis ? "BabyGecko plan" : "Edit independent plan"}
          >
            {plan.short ? "Short" : "Long"} · {fmtUsd(plan.size)} <SlidersHorizontal size={12} />
          </button>
          {result ? (
            <>
              <span className="text-neg">Risk {fmtUsd(result.loss)}</span>
              <span className={result.profit > 0 ? "text-pos" : "text-neg"}>Target P&amp;L {fmtUsd(result.profit)}</span>
              <span>{result.ratio.toFixed(2)}R</span>
            </>
          ) : (
            <span className="text-warn">Check stop, entry and target</span>
          )}
          <button
            className="ml-auto"
            aria-label="Close plan"
            onClick={() => {
              setPlan(null);
              setMenu(null);
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}
      <div className="pro-foot">
        {snapshot ? (
          <span>{snapshot.label} · UTC</span>
        ) : (
          <button
            onClick={() => toggle("feed")}
            aria-label="Chart data source"
            title={fallback ? (onchain.data?.data.unavailable ?? "On-chain candles unavailable") : "Choose data source or history"}
          >
            {hasVolume ? "Solana pool" : "Global"} · {interval}
            <ChevronDown size={11} />
          </button>
        )}
        {!snapshot && q.data && (
          <SourceTag
            source={data?.pool && q.data?.meta.source === "GeckoTerminal" ? "GeckoTerminal" : "CoinGecko"}
            fetchedAt={q.data.meta?.fetchedAt}
            cacheStatus={q.data.meta?.cacheStatus}
          />
        )}
        {!snapshot && last && hasVolume && data?.seconds && <CandleClock end={last.time + data.seconds} />}
        {!snapshot && last && !hasVolume && <span>Closed · UTC</span>}
        {fourHour != null && (
          <span className="pro-long" title="Change vs the close of the pool candle starting four hours earlier">
            4h {fmtPct(fourHour)}
          </span>
        )}
        {data?.pool?.liquidity != null && (
          <span className="pro-long" title={data.pool.dex + " · " + data.pool.name + " · " + ago(data.pool.observed ?? 0)}>
            Liquidity {fmtUsd(data.pool.liquidity, { compact: true })}
            {data.pool.stale ? " · stale" : ""}
          </span>
        )}
        {!snapshot && q.error && last && <span className="text-warn">Refresh failed</span>}
        {!snapshot && last && hasVolume && data?.seconds && Date.now() / 1000 > last.time + data.seconds + 120 && (
          <span className="text-warn">Last bar {ago(last.time * 1000)}</span>
        )}
        <div className="pro-range ml-auto" aria-label="Visible history">
          {times
            .filter(
              ([, s]) =>
                !s ||
                (last &&
                  data &&
                  last.time - data.candles[0]!.time >= s &&
                  s >=
                    (data.seconds ?? (interval === "30m" ? 1800 : interval === "1h" ? 3600 : interval === "4h" ? 14400 : 345600)) * 4),
            )
            .map(([l, s]) => (
              <button key={l} title={"Show " + l} onClick={() => zoom(s)}>
                {l}
              </button>
            ))}
        </div>
        <a
          href="https://www.tradingview.com/"
          target="_blank"
          rel="noreferrer"
          title="Lightweight Charts™ by TradingView"
          className="hover:underline"
        >
          TradingView
        </a>
      </div>
    </div>
  );
}
