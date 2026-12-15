"use client";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Minus, RefreshCw } from "lucide-react";
import { GeckoMark } from "./GeckoMark";
import { tabQuery } from "./data";
import { assessPlan, stamp, type PlanInput, type Analysis } from "./trade-plan";
import { syncRecord } from "./record-store";
import { TrackRecord } from "./TrackRecord";
import type { ChatMsg } from "@/store/babygecko";
import type { Plan } from "../trade/chart-model";

const method =
  "61 closed candles · 2 bars on each side confirm a pivot. A close through a level retires it. Allow 0.4 ATR for a retest and require 1.5R after costs.";
const costs = "10 bps per side and 10 bps exit slippage. Excludes financing and network fees. Chart simulation only.";
type Context = Omit<PlanInput, "now" | "capital" | "riskPct"> & { identity: string; source: string };
type Decision = { identity: string; analysis: Analysis; previous?: string };
export function usePlanReview(context: Context) {
  const { data, stale, fetchedAt, futures } = context;
  useEffect(() => { syncRecord({ data, stale, fetchedAt, futures }); }, [data, stale, fetchedAt, futures]);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [capital, setCapital] = useState(1000);
  const [riskPct, setRiskPct] = useState(1);
  const [, setClock] = useState(0);
  const active = decision?.identity === context.identity ? decision : null;
  const evaluate = () => assessPlan({ ...context, now: Date.now(), capital, riskPct });
  const current = active ? evaluate() : null;
  const original = active?.analysis;
  const changed =
    !!original &&
    !!current &&
    (original.closeTime !== current.closeTime ||
      original.state !== current.state ||
      original.plan?.entry !== current.plan?.entry ||
      original.plan?.stop !== current.plan?.stop ||
      original.plan?.target !== current.plan?.target);
  // Never replace a setup on refresh. Retire it until the trader explicitly rechecks.
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (changed && capital > 0 && riskPct > 0 && riskPct <= 100) setExpired(true);
  }, [changed, capital, riskPct]);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setClock(Date.now()), 5000);
    return () => clearInterval(id);
  }, [active]);
  const outdated = expired || (changed && capital > 0 && riskPct > 0 && riskPct <= 100);
  const analysis: Analysis | null = !current
    ? null
    : outdated
      ? {
          ...current,
          plan: undefined,
          why: [],
          state: "wait",
          headline: "Review expired",
          next:
            "The previous result is no longer current. " +
            (current.state === "ready" ? "Recheck the updated setup to draw levels." : current.headline + " · " + current.next),
        }
      : current;
  const generate = () => {
    const next = evaluate();
    syncRecord(context,next);
    const old = active?.analysis;
    const change = next.checks.flatMap((c) => {
      const prior = old?.checks.find((x) => x.label === c.label);
      return prior && prior.pass !== c.pass ? [c.label + (c.pass ? " now passes" : " now fails")] : [];
    });
    const previous = old
      ? [old.headline + " → " + next.headline, old.closeTime !== next.closeTime ? "new close" : "", ...change]
          .filter(Boolean)
          .join(" · ")
      : "";
    setExpired(false);
    setDecision({ identity: context.identity, analysis: next, previous });
    return next;
  };
  const clear = () => {
    setDecision(null);
    setExpired(false);
  };
  const source = context.source;
  const chat = (a: Analysis): Pick<ChatMsg, "text" | "lines" | "method" | "notes" | "caveats" | "status"> => ({
    status: a.state === "unavailable" ? "PARTIAL" : "SUPPORTED",
    text: a.headline + " · " + (context.data?.granularity ?? "") + " snapshot",
    lines: [
      {
        text: source + (a.closeTime ? " · closed " + stamp(a.closeTime) : ""),
        source: {
          provider: source.startsWith("GeckoTerminal") ? "GeckoTerminal" : "CoinGecko",
          endpoint: context.data?.source === "global" ? "Global OHLC" : "Solana OHLCV",
          at: context.fetchedAt ? new Date(context.fetchedAt).toISOString() : null,
        },
      },
      ...a.why.map((w) => ({ text: w.label + " " + w.value + " · " + w.reason })),
      ...a.checks.map((c) => ({ text: (c.pass ? "Pass" : "Missing") + " · " + c.label + " · " + c.text })),
    ],
    method,
    notes: [a.next],
    caveats: [costs, "Historical snapshot. Recheck on the chart before relying on these observations."],
  });
  return {
    preview: { data, stale, fetchedAt, futures, capital, riskPct },
    analysis,
    active,
    generate,
    clear,
    source,
    chat,
    capital,
    riskPct,
    setCapital,
    setRiskPct,
    fetchedAt: context.fetchedAt,
  };
}

export function PlanReview({
  review,
  assetId,
  manual,
  futures,
}: {
  review: ReturnType<typeof usePlanReview>;
  assetId?: string;
  manual: (plan: Plan) => void;
  futures: boolean;
}) {
  const a = review.analysis;
  if (!a) return null;
  return (
    <section className="bg-plan" aria-label="BabyGecko analysis" data-testid="plan-review">
      <div className="flex items-center justify-between gap-1">
        <strong className={a.state === "ready" ? "text-pos" : "text-warn"}>
          {a.headline}
        </strong>
        <button onClick={review.generate} title="Recheck the latest chart data" className="text-brand-fg">
          <RefreshCw size={12} />
          Recheck
        </button>
      </div>
      <div className="text-[11px] text-fg-3">
        {review.source}
        {futures ? " · Spot reference for futures" : " · Spot"}
        {a.closeTime && <div>Closed {stamp(a.closeTime)}</div>}
      </div>
      {review.active?.previous && <p className="text-fg-3">Last check · {review.active.previous}</p>}
      <p className="text-fg-2">
        {a.next}
      </p>
      {a.why.map((w) => (
        <div key={w.label} className="bg-plan-step">
          <div className="flex justify-between gap-1 font-medium text-fg">
            <span>{w.label}</span>
            <span className="num">{w.value}</span>
          </div>
          <p>{w.reason}</p>
        </div>
      ))}
      {a.checks.length > 0 && (
        <div>
          <div className="mb-1 font-medium text-fg">
            Setup checks · {a.checks.filter((c) => c.pass).length}/{a.checks.length}
          </div>
          {a.checks.map((c) => (
            <div className="mb-1 flex items-start gap-1.5" key={c.label}>
              {c.pass ? (
                <Check size={14} className="mt-0.5 shrink-0 text-pos" />
              ) : (
                <Minus size={14} className="mt-0.5 shrink-0 text-warn" />
              )}
              <span>
                <b className={c.pass ? "text-fg-2" : "text-warn"}>
                  <span className="sr-only">{c.pass ? "Passed" : "Missing"} </span>
                  {c.label}
                </b>{" "}
                · {c.text}
              </span>
            </div>
          ))}
        </div>
      )}
      {assetId && <Daily assetId={assetId} />}
      {(!assetId || futures) && <TrackRecord preview={review.preview} now={Date.now()} />}
      <div className="grid grid-cols-2 gap-2">
        <label>
          Paper capital · USD
          <input
            className="pro-input"
            type="number"
            min="0"
            step="any"
            value={review.capital || ""}
            onChange={(e) => review.setCapital(Number(e.target.value))}
          />
        </label>
        <label>
          Risk budget · %
          <input
            className="pro-input"
            type="number"
            min="0"
            max="100"
            step="any"
            value={review.riskPct || ""}
            onChange={(e) => review.setRiskPct(Number(e.target.value))}
          />
        </label>
      </div>
      <div className="text-[11px] text-fg-3 space-y-1">
        <p>{costs}</p>
        <p>{method}</p>
        {review.fetchedAt && <p>Feed retrieved {stamp(review.fetchedAt)}</p>}
      </div>
      {a.plan && (
        <button onClick={() => manual(a.plan!)} className="bg-raised w-full">
          Edit as manual plan
        </button>
      )}
    </section>
  );
}

function Daily({ assetId }: { assetId: string }) {
  const q = useQuery({ ...tabQuery(assetId, "levels"), retry: false });
  const facts = q.data?.data.statements?.filter((s) => /Trend \(daily\)|Nearest (support|resistance)/i.test(s.text)).slice(0, 3) ?? [];
  return (
    <details>
      <summary className="cursor-pointer text-fg-2">Daily context · separate from entry rules</summary>
      {facts.length ? (
        facts.map((f) => (
          <p className="mt-1" key={f.text}>
            {f.text}{" "}
            <span className="text-fg-3">
              {f.source.endpoint} · {f.source.at}
            </span>
          </p>
        ))
      ) : (
        <p>{q.isLoading ? "Checking daily levels…" : "Daily context unavailable."}</p>
      )}
    </details>
  );
}

export function PlanTrigger({ active, onClick }: { active: boolean; onClick: () => void }) {
  return (
    <button
      className="bg-plan-trigger"
      aria-label="Generate plan with BabyGecko"
      title="Generate plan with BabyGecko"
      aria-expanded={active}
      onClick={onClick}
    >
      <GeckoMark size={19} title="" />
      <span>
        Generate<span className="pro-long"> plan</span>
      </span>
    </button>
  );
}
