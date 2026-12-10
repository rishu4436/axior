import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { validateAction, ACTION_TYPES } from "./actions";
import { pickInsight, LOW_PRIORITY_COOLDOWN_MS, type Insight } from "./insights";
import { pageOf } from "./context";

describe("typed action validation", () => {
  const ctx = { version: 3, marketId: "sol" };
  it("accepts a valid zones action for the current context", () => expect(validateAction({ type: "DRAW_ZONES", marketId: "sol", timeframe: "1D", evidenceId: "technicals.levels:sol", contextVersion: 3 }, ctx).ok).toBe(true));
  it("accepts intraday zones limited to one side", () => expect(validateAction({ type: "DRAW_ZONES", marketId: "sol", timeframe: "2h", evidenceId: "technicals.levels:sol", contextVersion: 3, sides: ["support"] }, ctx).ok).toBe(true));
  it.each([[[]], [["buy"]], ["support"]])("rejects bad zone sides %j", (sides) => expect(validateAction({ type: "DRAW_ZONES", marketId: "sol", timeframe: "2h", evidenceId: "x", contextVersion: 3, sides }, ctx)).toMatchObject({ ok: false, reason: "INVALID_FIELD" }));
  it("rejects a stale context version (user navigated away)", () => expect(validateAction({ type: "DRAW_ZONES", marketId: "sol", timeframe: "1D", evidenceId: "x", contextVersion: 2 }, ctx)).toMatchObject({ ok: false, reason: "STALE_CONTEXT" }));
  it("rejects zones for a different market", () => expect(validateAction({ type: "DRAW_ZONES", marketId: "bonk", timeframe: "1D", evidenceId: "x", contextVersion: 3 }, ctx)).toMatchObject({ ok: false, reason: "MARKET_MISMATCH" }));
  it.each(["SUBMIT_ORDER", "SIGN_TRANSACTION", "SET_LEVERAGE", "BORROW", "WITHDRAW", "ENABLE_BROADCAST", "eval"])("rejects unknown/mutation type %s", (type) => expect(validateAction({ type, contextVersion: 3 }, ctx)).toMatchObject({ ok: false, reason: "UNKNOWN_TYPE" }));
  it("no action type can touch financial state", () => { for (const t of ACTION_TYPES) expect(t).not.toMatch(/ORDER|SIGN|SUBMIT|SEND|SWAP|BORROW|REPAY|WITHDRAW|DEPOSIT|LEVERAGE|FUND|BROADCAST|EXECUTE/); });
  it("indicators not on the chart are reported unavailable", () => expect(validateAction({ type: "TOGGLE_INDICATOR", indicator: "VWAP", on: true, contextVersion: 3 }, ctx)).toMatchObject({ ok: false, reason: "UNAVAILABLE" }));
  it("rejects bad timeframes and ids", () => { expect(validateAction({ type: "SET_TIMEFRAME", timeframe: "4x", marketId: "sol", contextVersion: 3 }, ctx).ok).toBe(false); expect(validateAction({ type: "OPEN_RESEARCH_SECTION", section: "javascript:alert(1)", contextVersion: 3 }, ctx).ok).toBe(false); });
  it("scanner filters are bounded", () => expect(validateAction({ type: "APPLY_SCANNER_FILTERS", filters: { list: Array.from({ length: 7 }, () => ({ metric: "price", op: "gt", value: 1 })) }, contextVersion: 3 }, ctx).ok).toBe(false));
});

describe("proactive insight dedupe and cooldown", () => {
  const now = 1_000_000_000;
  const i = (id: string, priority: Insight["priority"]): Insight => ({ id, page: "trade", assetId: "sol", priority, text: id, at: now });
  it("prefers higher priority", () => expect(pickInsight([i("a", "low"), i("b", "high")], {}, [], now)!.id).toBe("b"));
  it("dismissed never returns", () => expect(pickInsight([i("a", "high")], {}, ["a"], now)).toBeNull());
  it("low priority waits out the cooldown", () => { expect(pickInsight([i("a", "low")], { a: now - 60_000 }, [], now)).toBeNull(); expect(pickInsight([i("a", "low")], { a: now - LOW_PRIORITY_COOLDOWN_MS }, [], now)!.id).toBe("a"); });
});

describe("routing context", () => {
  it.each([["/trade/sol", "trade"], ["/intelligence/asset/bonk", "research"], ["/portfolio", "portfolio"], ["/", "home"], ["/earn", "earn"]])("%s", (p, k) => expect(pageOf(p)).toBe(k));
});

describe("BabyGecko Core package is pure", () => {
  const dir = join(__dirname);
  const src = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
  it("no network, eval or LLM provider calls", () => {
    for (const re of [/\bfetch\s*\(/, /XMLHttpRequest/, /\beval\s*\(/, /new Function\s*\(/, /openai|anthropic|xai|gemini|llm/i, /sendTransaction|signTransaction|Keypair/]) expect(src).not.toMatch(re);
  });
  it("WATCH_LEVELS: only levels-engine timeframes and a boolean; a local alert preference, never an order", () => {
    expect(validateAction({ type: "WATCH_LEVELS", marketId: "sol", timeframe: "1h", on: true, contextVersion: 1 }, { version: 1 }).ok).toBe(true);
    expect(validateAction({ type: "WATCH_LEVELS", marketId: "sol", timeframe: "1D", on: false, contextVersion: 1 }, { version: 1 }).ok).toBe(true);
    expect(validateAction({ type: "WATCH_LEVELS", marketId: "sol", timeframe: "15m", on: true, contextVersion: 1 }, { version: 1 }).ok).toBe(false);
    expect(validateAction({ type: "WATCH_LEVELS", marketId: "sol", timeframe: "1h", on: "yes", contextVersion: 1 }, { version: 1 }).ok).toBe(false);
  });
});
