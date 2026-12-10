import { describe, expect, it } from "vitest";
import { journalEntries, journalReport, filterJournal, journalCsv, journalJson, parseTags, journalWindowDays, JOURNAL_MIN_SAMPLE, type PaperFillIn } from "./journal";

const H = 3600_000;
const f = (o: Partial<PaperFillIn> & Pick<PaperFillIn, "id" | "at" | "side">): PaperFillIn => ({
  clientOrderId: o.id, instrument: "SPOT", assetId: "sol", symbol: "SOL", quantity: "1", referencePrice: "100", fillPrice: "100", fee: "0.1", realizedPnl: null, priceSource: "coingecko", priceObservedAt: o.at, ...o,
});

describe("journal (§11)", () => {
  it("hand-computed buy/sell: holding duration, realized result as recorded (average cost), shortfall signs", () => {
    const fills = [
      f({ id: "b1", at: 0, side: "BUY", fillPrice: "101" }),            // buy 1 bp... (101-100)/100 = +100 bps adverse
      f({ id: "b2", at: 2 * H, side: "BUY", fillPrice: "99" }),          // favorable: −100 bps
      f({ id: "s1", at: 5 * H, side: "SELL", quantity: "2", fillPrice: "110", referencePrice: "110", realizedPnl: "19.8" }),
    ];
    const es = journalEntries({ fills, marks: { sol: { price: 120, at: 6 * H, source: "coingecko" } } });
    expect(es.map((e) => e.id)).toEqual(["s1", "b2", "b1"]);
    const s1 = es[0]!, b1 = es[2]!, b2 = es[1]!;
    expect(s1.holdingMs).toBe(5 * H); // from the fill that took SOL off flat
    expect(b1.shortfallBps).toBeCloseTo(100); expect(b2.shortfallBps).toBeCloseTo(-100); expect(s1.shortfallBps).toBeCloseTo(0);
    expect(b1.sinceEntryPct).toBeCloseTo(((120 - 101) / 101) * 100); expect(s1.sinceEntryPct).toBeNull();
    const r = journalReport(es, "PAPER", 0, 24 * H);
    expect(r.count).toBe(3); expect(r.realized).toBeCloseTo(19.8); expect(r.realizedCount).toBe(1); expect(r.wins).toBe(1);
    expect(r.fees).toBeCloseTo(0.3); expect(r.notional).toBeCloseTo(101 + 99 + 220);
    expect(r.execution!.measured).toBe(3); expect(r.avgHoldingMs).toBe(5 * H);
    expect(r.patterns).toEqual([]); expect(r.sampleNote).toMatch(/fewer than 10/);
  });

  it("never invents P&L: no recorded realized result → null; perps hold open→close by order id", () => {
    const es = journalEntries({ fills: [f({ id: "p1", clientOrderId: "c1", at: 0, side: "LONG", instrument: "PERP" }), f({ id: "p2", clientOrderId: "c1:close", at: 3 * H, side: "CLOSE", instrument: "PERP" })] });
    expect(es.find((e) => e.id === "p2")!.holdingMs).toBe(3 * H);
    const r = journalReport(es, "PAPER", 0, 10 * H);
    expect(r.realized).toBeNull(); expect(r.execution).toBeNull();
  });

  it("live receipts: separate label, no USD fields, quote-basis shortfall, wallet-scoped; labels never mixed", () => {
    const rc = { classification: "MAINNET_SETTLED" as const, signature: "sig1", slot: 1, inputSymbol: "USDC", outputSymbol: "SOL", inputDecimals: 6, outputDecimals: 9, actualInAtomic: "10000000", actualOutAtomic: "66000000", minimumOutAtomic: "65000000", shortfallBps: "-3.2", minimumRespected: true, feeLamports: "5000", wallet: "W", reconciledAt: 2 * H };
    const es = journalEntries({ fills: [f({ id: "b1", at: H, side: "BUY" })], receipts: [rc, { ...rc, signature: "other", wallet: "X" }, { ...rc, signature: "fork1", classification: "FORK" }], wallet: "W" });
    expect(es).toHaveLength(3);
    const m = es.find((e) => e.id === "sig1")!;
    expect(m.notional).toBeNull(); expect(m.realizedPnl).toBeNull(); expect(m.feeSol).toBeCloseTo(0.000005); expect(m.shortfallBasis).toBe("quote"); expect(m.fillPrice).toBeCloseTo(0.0066);
    const mr = journalReport(es, "MAINNET_SETTLED", 0, 10 * H);
    expect(mr.count).toBe(1); expect(mr.realized).toBeNull(); expect(mr.notional).toBeNull(); expect(mr.worstLive!.id).toBe("sig1");
    expect(journalReport(es, "PAPER", 0, 10 * H).count).toBe(1); expect(journalReport(es, "FORK", 0, 10 * H).count).toBe(1);
  });

  it("patterns only with ≥ 10 trades, as observations", () => {
    const fills = Array.from({ length: JOURNAL_MIN_SAMPLE }, (_, i) => f({ id: `b${i}`, at: i * 60_000, side: "BUY", fillPrice: i < 7 ? "100.5" : "99.5" }));
    const r = journalReport(journalEntries({ fills }), "PAPER", 0, DAYMS);
    expect(r.sampleNote).toBeNull();
    expect(r.patterns).toContain("SOL was 100% of trades (10 of 10).");
    expect(r.patterns).toContain("7 of 10 measured fills were worse than the reference price at fill time.");
    expect(r.patterns.join(" ")).not.toMatch(/should|recommend|better trader/i);
  });

  it("notes, tags, filter, CSV escaping and JSON export", () => {
    const es = journalEntries({ fills: [f({ id: "b1", at: 0, side: "BUY" }), f({ id: "b2", at: H, side: "BUY", symbol: "JUP", assetId: "jup" })], notes: { b1: { note: "=HYPERLINK(\"x\")", tags: ["fomo"] } } });
    expect(filterJournal(es, { tag: "fomo" }).map((e) => e.id)).toEqual(["b1"]);
    expect(filterJournal(es, { symbol: "JUP" }).map((e) => e.id)).toEqual(["b2"]);
    expect(filterJournal(es, { text: "hyperlink" })).toHaveLength(1);
    const csv = journalCsv(es);
    expect(csv.split("\n")[0]).toContain("signature");
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(JSON.parse(journalJson(es, 0)).entries).toHaveLength(2);
    expect(parseTags("#FOMO, breakout  fomo, a b")).toEqual(["fomo", "breakout", "a", "b"]);
    expect(journalWindowDays("weekly journal")).toBe(7); expect(journalWindowDays("daily report")).toBe(1); expect(journalWindowDays("my journal")).toBeNull();
  });
});
const DAYMS = 86_400_000;
