import { describe, expect, it } from "vitest";
import { createDemoAccount, openLoan, openPerp, spotMarketOrder, type LoanMarketSnapshot } from "@axior/paper-trading";
import { DEFAULT_THRESHOLDS, diffAlerts, dispatch, evaluate, usEquitySessionOpen, type MonitorInput, type NotificationChannel, type RwaState } from "./index";

const T0 = Date.UTC(2026, 11, 2, 15, 0); // Wed 10:00 New York
const tick = (price: string, assetId = "sol") => ({ assetId, price, observedAt: T0, source: "test" });
const mkt: LoanMarketSnapshot = { source: "jupiter-lend vault #1 (test)", maxLtv: "0.8", liquidationThreshold: "0.85", borrowApr: "0.0468", supplyApr: "0.0346", snapshotAt: T0 };
const perpAcct = () => openPerp(createDemoAccount("d", "10000", T0), { clientOrderId: "p", assetId: "sol", symbol: "SOL", side: "LONG", collateral: "100", leverage: "10", tick: tick("100"), feeBps: 0, slippageBps: 0, maintenanceMarginRate: "0.005", maxLeverage: "20" }, T0);
const loanAcct = () => {
  const a = spotMarketOrder(createDemoAccount("d", "10000", T0), { clientOrderId: "b", side: "BUY", assetId: "sol", symbol: "SOL", quantity: "10", tick: tick("100"), feeBps: 0, slippageBps: 0 }, T0);
  return openLoan(a, { clientOrderId: "l", collateralAssetId: "sol", collateralSymbol: "SOL", collateralQty: "10", borrowUsd: "700", tick: tick("100"), market: mkt }, T0);
};
const base = (over: Partial<MonitorInput>): MonitorInput => ({ now: T0, marks: {}, demo: null, perpRates: {}, perpRateBaseline: {}, loanLiveApr: {}, rwa: [], scope: { held: ["sol"], watched: [], investigated: [] }, ...over });
const mark = (price: number, at = T0) => ({ sol: { price, observedAt: at } });

describe("perp monitoring", () => {
  it("liquidation distance tiers (liq ≈ 90.45 for 10× long from 100, mmr 0.5%)", () => {
    const kinds = (p: number) => evaluate(base({ demo: perpAcct(), marks: mark(p) })).filter((a) => a.kind === "LIQUIDATION_RISK").map((a) => a.severity);
    expect(kinds(95)).toEqual(["critical"]); // 4.8%
    expect(kinds(105)).toEqual(["warning"]); // 13.9%
    expect(kinds(120)).toEqual([]);
    const a = evaluate(base({ demo: perpAcct(), marks: mark(95) }))[0]!;
    expect(a.classification).toBe("PAPER");
    expect(a.evidence.liquidationPrice).toMatch(/^90\.452/);
  });

  it.each(["BTC", "ETH", "SOL"])("links all %s position warnings to the matching futures market", (symbol) => {
    const id = symbol.toLowerCase();
    const account = perpAcct();
    account.perps[0] = { ...account.perps[0]!, assetId: id, symbol };
    const alerts = evaluate(base({
      demo: account, marks: { [id]: { price: 95, observedAt: T0 } },
      perpRates: { [id]: { long: "0.0002", short: "0.0001", observedAt: T0 } }, perpRateBaseline: { pos_1: "0.000015" },
    }));
    expect(alerts.map((a) => a.kind).sort()).toEqual(["BORROW_COST", "FINANCING_CHANGE", "LIQUIDATION_RISK"]);
    expect(alerts.every((a) => a.link === `/futures?market=${symbol}`)).toBe(true);
  });

  it("borrow cost as a share of margin uses the live hourly rate; rate change versus baseline", () => {
    const ev = (rate: string, baseline?: string) => evaluate(base({ demo: perpAcct(), marks: mark(120), perpRates: { sol: { long: rate, short: rate, observedAt: T0 } }, perpRateBaseline: baseline ? { pos_1: baseline } : {} }));
    expect(ev("0.000015").filter((a) => a.kind === "BORROW_COST")).toEqual([]); // 1200 × 0.000015 × 24 = 0.432 → 0.43% of 100
    const w = ev("0.0001").find((a) => a.kind === "BORROW_COST")!;
    expect(w.severity).toBe("warning");
    expect(w.evidence.projected24hUsd).toBe("2.88");
    expect(ev("0.0002").find((a) => a.kind === "BORROW_COST")!.severity).toBe("critical");
    const ch = ev("0.00003", "0.000015").find((a) => a.kind === "FINANCING_CHANGE")!;
    expect(ch.severity).toBe("warning");
    expect(ch.evidence.relativeChange).toBeCloseTo(1, 12);
    // tiny absolute move is ignored even when relative change is large: 0.0000001 → 0.0000002 /h ≈ 0.09%/yr
    expect(ev("0.0000002", "0.0000001").find((a) => a.kind === "FINANCING_CHANGE")).toBeUndefined();
  });

  it("stale or missing marks pause risk checks and say so instead of guessing", () => {
    const out = evaluate(base({ demo: perpAcct(), marks: mark(95, T0 - 11 * 60_000) }));
    expect(out.map((a) => a.kind)).toEqual(["DATA_STALE"]);
    expect(evaluate(base({ demo: perpAcct() })).map((a) => a.kind)).toEqual(["DATA_STALE"]);
  });
});

describe("loan monitoring", () => {
  it("health tiers, collateral deterioration, live rate change, net carry", () => {
    const acct = loanAcct();
    const id = acct.loans![0]!.id;
    const at = (p: number, live?: number) => evaluate(base({ demo: acct, marks: mark(p), loanLiveApr: live ? { [id]: { apr: live, observedAt: T0 } } : {} }));
    expect(at(100).find((a) => a.kind === "LIQUIDATION_RISK")!.severity).toBe("warning"); // HF 1.214
    expect(at(90).find((a) => a.kind === "LIQUIDATION_RISK")!.severity).toBe("critical"); // HF 1.093
    expect(at(120).find((a) => a.kind === "LIQUIDATION_RISK")).toBeUndefined();
    expect(at(88).find((a) => a.kind === "COLLATERAL_DETERIORATION")!.severity).toBe("info"); // −12%
    expect(at(100).find((a) => a.kind === "COLLATERAL_DETERIORATION")).toBeUndefined();
    const fc = at(120, 0.08).find((a) => a.kind === "FINANCING_CHANGE")!;
    expect(fc.severity).toBe("warning");
    expect(fc.classification).toBe("LIVE_DATA");
    expect(at(120, 0.05).find((a) => a.kind === "FINANCING_CHANGE")).toBeUndefined(); // +6.8% relative
  });
});

describe("RWA monitoring is personalised by scope", () => {
  const r: RwaState = { assetId: "nvdax", symbol: "NVDAx", isEquity: true, paused: false, permanentDelegate: "PD111", freezeAuthority: "FA111", multiplier: 1, pendingMultiplier: { value: 1.002, effectiveAt: T0 + 2 * 86_400_000 }, referenceStatus: "BLOCKED", referenceReason: "STALE: underlying 90 days old" };
  const ev = (scope: MonitorInput["scope"], now = T0, extra: Partial<RwaState> = {}) => evaluate(base({ now, rwa: [{ ...r, ...extra }], scope }));
  it("out-of-scope assets produce nothing; held gets controls + reference; watched gets corporate actions only", () => {
    expect(ev({ held: [], watched: [], investigated: [] })).toEqual([]);
    expect(ev({ held: ["nvdax"], watched: [], investigated: [] }).map((a) => a.kind).sort()).toEqual(["RWA_CONTROL", "RWA_CORPORATE_ACTION", "RWA_REFERENCE"]);
    expect(ev({ held: [], watched: ["nvdax"], investigated: [] }).map((a) => a.kind)).toEqual(["RWA_CORPORATE_ACTION"]);
    expect(ev({ held: [], watched: [], investigated: ["nvdax"] }, T0, { paused: true }).map((a) => `${a.kind}:${a.severity}:${a.scope}`)).toEqual(["RWA_CONTROL:critical:investigated", "RWA_CORPORATE_ACTION:warning:investigated"]);
  });
  it("US session: closed on weekends and outside 09:30–16:00 New York (DST aware)", () => {
    expect(usEquitySessionOpen(T0)).toBe(true);
    expect(usEquitySessionOpen(Date.UTC(2026, 11, 5, 15, 0))).toBe(false); // Saturday
    expect(usEquitySessionOpen(Date.UTC(2026, 6, 1, 13, 29))).toBe(false); // 09:29 EDT
    expect(usEquitySessionOpen(Date.UTC(2026, 6, 1, 13, 30))).toBe(true); // 09:30 EDT
    expect(ev({ held: [], watched: ["nvdax"], investigated: [] }, Date.UTC(2026, 11, 5, 15, 0)).map((a) => a.kind)).toContain("RWA_MARKET_HOURS");
  });
  it("observes exchange holidays and short trading days in New York time", () => {
    const open = (iso: string) => usEquitySessionOpen(Date.parse(iso));
    expect(open("2026-04-03T15:00Z")).toBe(false); // Good Friday
    expect(open("2026-07-03T15:00Z")).toBe(false); // Saturday July 4 observed Friday
    expect(open("2027-07-05T15:00Z")).toBe(false); // Sunday July 4 observed Monday
    expect(open("2026-11-26T16:00Z")).toBe(false); // Thanksgiving
    expect(open("2026-11-27T17:59Z")).toBe(true);
    expect(open("2026-11-27T18:00Z")).toBe(false);
    expect(open("2026-12-24T18:00Z")).toBe(false);
    expect(open("2026-12-25T15:00Z")).toBe(false);
    expect(open("2027-12-31T15:00Z")).toBe(true); // Saturday New Year exception
    expect(open("2025-07-03T16:59Z")).toBe(true);
    expect(open("2025-07-03T17:00Z")).toBe(false);
  });
});

describe("notification infrastructure", () => {
  it("notifies once on raise and again only on escalation; resolutions are recorded, muted keys skipped", async () => {
    const warn = evaluate(base({ demo: perpAcct(), marks: mark(105) }));
    const crit = evaluate(base({ demo: perpAcct(), marks: mark(95) }));
    const sent: string[] = [];
    const ch: NotificationChannel = { id: "test", label: "t", minSeverity: "warning", deliver: (a, e) => { sent.push(`${e}:${a.severity}`); } };
    let s = diffAlerts({}, warn, T0);
    await dispatch(s.events, s.active, [ch], () => false);
    s = diffAlerts(s.active, warn, T0 + 1);
    expect(s.events).toEqual([]);
    s = diffAlerts(s.active, crit, T0 + 2);
    await dispatch(s.events, s.active, [ch], () => false);
    const r = diffAlerts(s.active, [], T0 + 3);
    expect(r.events.map((e) => e.event)).toEqual(["resolved"]);
    expect(sent).toEqual(["raised:warning", "escalated:critical"]);
    const again = diffAlerts({}, crit, T0 + 4);
    expect(await dispatch(again.events, again.active, [ch], () => true)).toEqual([]);
    const bad: NotificationChannel = { id: "bad", label: "b", minSeverity: "info", deliver: () => { throw new Error("down"); } };
    expect((await dispatch(again.events, again.active, [bad], () => false))[0]).toMatchObject({ ok: false, error: "down" });
  });
  it("thresholds are explicit and deterministic", () => {
    const i = base({ demo: perpAcct(), marks: mark(105) });
    expect(evaluate(i)).toEqual(evaluate(i));
    expect(evaluate(i, { ...DEFAULT_THRESHOLDS, liqDistanceWarn: 0.1 }).filter((a) => a.kind === "LIQUIDATION_RISK")).toEqual([]);
  });
});
