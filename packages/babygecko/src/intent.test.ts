import { describe, expect, it } from "vitest";
import { resolveIntent, MAX_INPUT_BYTES, stripQuotes } from "./intent";
import { byRegistryId, toRef } from "./catalog";
import { findTimeframes } from "./timeframe";
import { parseFilters, describeFilter, parseTrends, describeTrend } from "./numbers";

const SOL = toRef(byRegistryId("sol")!);
const kinds = (t: string, o = {}) => resolveIntent(t, o).intents.map((i) => i.kind);

describe("standalone commands in context", () => {
  it.each([["support"], ["resistance"], ["s/r"], ["S&R"], ["SR"], ["levels"], ["key levels"], ["floor"], ["ceiling"]])("%s → DRAW_LEVELS on the active market", (t) => {
    const r = resolveIntent(t, { activeAsset: SOL });
    expect(r.status).toBe("SUPPORTED");
    expect(r.intents[0]!.kind).toBe("DRAW_LEVELS");
    expect(r.intents[0]!.assets[0]!.symbol).toBe("SOL");
  });
  it("RSI alone toggles the indicator", () => { const r = resolveIntent("RSI", { activeAsset: SOL }); expect(r.intents[0]).toMatchObject({ kind: "SHOW_INDICATOR", indicator: "RSI", indicatorOn: true }); });
  it("analyze Bitcoin resolves native BTC (not wrapped)", () => { const r = resolveIntent("analyze Bitcoin"); expect(r.intents[0]!.kind).toBe("ANALYZE_ASSET"); expect(r.intents[0]!.assets[0]!.canonicalId).toBe("cg:bitcoin"); });
  it("bare ticker is an analysis request", () => expect(kinds("BONK")).toEqual(["ANALYZE_ASSET"]));
  it("$JUP with a dollar sign", () => expect(resolveIntent("$JUP trend").intents[0]!.assets[0]!.symbol).toBe("JUP"));
  it("mint address resolves case-sensitively", () => { const r = resolveIntent(`analyze ${byRegistryId("bonk")!.mint}`); expect(r.intents[0]!.assets[0]!.symbol).toBe("BONK"); });
});

describe("no blind keyword triggering", () => {
  it("'unsupported' does not match support", () => expect(kinds("this feature is unsupported", { activeAsset: SOL })).not.toContain("DRAW_LEVELS"));
  it("SOL inside another word is not SOL", () => { const r = resolveIntent("the solid unsolved problem", {}); expect(r.intents.flatMap((i) => i.assets).some((a) => a.symbol === "SOL")).toBe(false); });
  it("quoted examples are ignored", () => { const r = resolveIntent('my friend typed "draw support for BONK" yesterday', { activeAsset: SOL }); expect(r.intents.some((i) => i.kind === "DRAW_LEVELS")).toBe(false); });
  it("negated actions are skipped", () => { const r = resolveIntent("don't draw support", { activeAsset: SOL }); expect(r.intents.some((i) => i.kind === "DRAW_LEVELS")).toBe(false); expect(r.skipped[0]!.reason).toBe("NEGATED_SKIPPED"); });
  it("hypothetical actions are skipped", () => expect(kinds("what if I drew resistance lines", { activeAsset: SOL })).not.toContain("DRAW_LEVELS"));
  it("incidental mention in a long paragraph does not trigger", () => {
    const para = "I have been reading a lot about crypto history and the community spirit around open networks, and honestly the resistance from traditional institutions to new technology always fascinated me as a story about culture and change over many decades";
    expect(kinds(para, { activeAsset: SOL })).not.toContain("DRAW_LEVELS");
  });
  it("but a clear request inside a long paragraph works", () => {
    const para = `${"I trade a little on weekends and I like simple charts. ".repeat(20)} Can you show me the support and resistance for SOL on the daily chart?`;
    const r = resolveIntent(para);
    expect(r.intents.map((i) => i.kind)).toContain("DRAW_LEVELS");
  });
  it("handles 1,000 words", () => { const t = `${"word ".repeat(1000)}. show SOL support`; const r = resolveIntent(t); expect(r.intents[0]!.kind).toBe("DRAW_LEVELS"); });
  it("rejects > 32 KiB with an explicit overflow error", () => { const r = resolveIntent("a".repeat(MAX_INPUT_BYTES + 1)); expect(r.status).toBe("UNSUPPORTED"); expect(r.reasons).toContain("INPUT_TOO_LONG"); });
  it("empty input", () => expect(resolveIntent("   ").reasons).toContain("EMPTY_INPUT"));
  it("stripQuotes keeps apostrophes in words", () => expect(stripQuotes("what's SOL's trend").text).toContain("what's"));
});

describe("execution requests are never execution intents", () => {
  it.each(["buy 10 SOL", "sell all my BONK now", "go long SOL with 10x leverage", "swap USDC to JUP", "set a stop loss on SOL"])("%s", (t) => {
    const r = resolveIntent(t, { activeAsset: SOL });
    expect(r.reasons).toContain("EXECUTION_NOT_SUPPORTED");
    expect(r.status).not.toBe("SUPPORTED");
    for (const i of r.intents) expect(["ANALYZE_ASSET", "SHOW_INDICATOR", "DRAW_LEVELS", "PORTFOLIO_BRIEF", "TOKEN_HEALTH"]).toContain(i.kind);
  });
  it("'unsupported' style negation still allows research", () => expect(resolveIntent("don't buy anything, just analyze SOL").intents[0]!.kind).toBe("ANALYZE_ASSET"));
});

describe("timeframes", () => {
  it.each([["one hour", "1h"], ["hourly", "1h"], ["60 min", "1h"], ["1h", "1h"], ["two hours", "2h"], ["2 hour", "2h"], ["three-hour", "3h"], ["4H", "4h"], ["daily", "1D"], ["weekly", "1W"], ["ek ghanta", "1h"], ["15m", "15m"]])("%s → %s", (t, tf) => {
    expect(findTimeframes(t.toLowerCase()).map((h) => h.tf)).toEqual([tf]);
  });
  it("3H is never silently turned into 4H", () => { const r = resolveIntent("SOL support on the 3h chart"); expect(r.intents[0]!.timeframes).toEqual(["3h"]); });
  it("multiple timeframes are retained", () => expect(resolveIntent("SOL support on 1h and 4h").intents[0]!.timeframes).toEqual(["1h", "4h"]));
  it("conflicting timeframe asks for clarification", () => { const r = resolveIntent("SOL support on 1h or 4h"); expect(r.status).toBe("AMBIGUOUS"); expect(r.clarify?.kind).toBe("timeframe"); });
  it("switch timeframe", () => expect(resolveIntent("switch to 4h chart", { activeAsset: SOL }).intents[0]).toMatchObject({ kind: "SET_TIMEFRAME", timeframes: ["4h"] }));
});

describe("assets, comparison, context", () => {
  it("compare retains all assets", () => { const r = resolveIntent("compare SOL vs JUP vs BONK"); expect(r.intents[0]!.kind).toBe("COMPARE_ASSETS"); expect(r.intents[0]!.assets.map((a) => a.symbol)).toEqual(["SOL", "JUP", "BONK"]); });
  it("compare one asset with the active market", () => { const r = resolveIntent("compare with JUP", { activeAsset: SOL }); expect(r.intents[0]!.assets.map((a) => a.symbol)).toEqual(["SOL", "JUP"]); });
  it("no asset and no context asks with compact choices", () => { const r = resolveIntent("draw support"); expect(r.status).toBe("AMBIGUOUS"); expect(r.clarify?.kind).toBe("asset"); expect(r.clarify!.choices.length).toBeGreaterThan(0); });
  it("previous chat asset is used for follow-ups", () => { const r = resolveIntent("and its news?", { previousAsset: SOL }); expect(r.intents[0]!.assets[0]!.symbol).toBe("SOL"); });
  it("unknown $TICKER is reported, not guessed", () => { const r = resolveIntent("analyze $FOOBARX"); expect(r.reasons).toContain("ASSET_UNKNOWN"); expect(r.intents.length).toBe(0); });
  it("typo correction on keywords", () => expect(kinds("show resistence", { activeAsset: SOL })).toContain("DRAW_LEVELS"));
  it("multi-clause message runs each clear task", () => { const r = resolveIntent("analyze SOL. then show RSI; and BONK news", {}); expect(r.intents.map((i) => i.kind)).toEqual(["ANALYZE_ASSET", "SHOW_INDICATOR", "SUMMARIZE_NEWS"]); expect(r.intents[2]!.assets[0]!.symbol).toBe("BONK"); });
  it("partial: unimplemented parts are stated, clear parts still run", () => { const r = resolveIntent("draw SOL support then replay SOL from March", {}); expect(r.status).toBe("PARTIAL"); expect(r.reasons).toContain("NOT_IMPLEMENTED"); });
  it("clear overlays is not a draw", () => expect(kinds("hide the zones", { activeAsset: SOL })).toEqual(["CLEAR_OVERLAYS"]));
  it("remove RSI turns the indicator off", () => expect(resolveIntent("remove RSI", { activeAsset: SOL }).intents[0]).toMatchObject({ kind: "SHOW_INDICATOR", indicatorOn: false }));
  it("wallet address → wallet research", () => { const r = resolveIntent("check wallet 6wJNu2enH5M15zJQCfqk8Fv6kQ8aLmcHVGGFvnaUtAWY"); expect(r.intents[0]).toMatchObject({ kind: "WALLET_RESEARCH", address: "6wJNu2enH5M15zJQCfqk8Fv6kQ8aLmcHVGGFvnaUtAWY" }); });
  it("my portfolio", () => expect(kinds("brief my portfolio")).toEqual(["PORTFOLIO_BRIEF"]));
  it("token health", () => expect(kinds("is BONK safe?")).toEqual(["TOKEN_HEALTH"]));
  it("RWA premium", () => expect(kinds("NVDAx premium")).toEqual(["RWA_ANALYSIS"]));
  it("explain move", () => expect(kinds("why is SOL down today")).toEqual(["EXPLAIN_MOVE"]));
});

describe("Hindi / Hinglish (selected, tested terms only)", () => {
  it("support resistance dikhao", () => expect(kinds("support resistance dikhao", { activeAsset: SOL })).toEqual(["DRAW_LEVELS"]));
  it("BTC ka analysis", () => { const r = resolveIntent("BTC ka analysis"); expect(r.intents[0]!.kind).toBe("ANALYZE_ASSET"); expect(r.intents[0]!.assets[0]!.symbol).toBe("BTC"); });
  it("ek ghanta timeframe", () => expect(resolveIntent("SOL support ek ghanta").intents[0]!.timeframes).toEqual(["1h"]));
});

describe("scanner filters", () => {
  it("parses units", () => {
    const f = parseFilters("volume above 1m and market cap under 10 lakh and up more than 5%").filters;
    expect(f.map(describeFilter)).toEqual(["24h volume > $1M", "Market cap < $1M", "24h change > +5%"]);
  });
  it("down 5% is a negative threshold", () => expect(parseFilters("tokens down 5%").filters[0]).toMatchObject({ metric: "change24h", op: "lt", value: -5 }));
  it("rejects negative liquidity / volume", () => expect(parseFilters("volume above -5m").invalid.length).toBe(1));
  it("scan intent carries filters", () => { const r = resolveIntent("scan Solana tokens with volume above 10m and up more than 3%"); expect(r.intents[0]!.kind).toBe("SCAN_MARKETS"); expect(r.intents[0]!.filters!.length).toBe(2); });
});

describe("multiple indicators (§5.2 'show RSI and MACD 1h')", () => {
  it("one intent per indicator, once each, timeframe kept", () => {
    const r = resolveIntent("show RSI and MACD 1h", { activeAsset: SOL });
    expect(r.intents.map((i) => i.indicator)).toEqual(["RSI", "MACD"]); expect(r.intents.every((i) => i.timeframes.includes("1h"))).toBe(true);
  });
  it("no duplicates when repeated", () => expect(resolveIntent("rsi rsi and rsi", { activeAsset: SOL }).intents).toHaveLength(1));
  it("remove both", () => expect(resolveIntent("remove rsi and macd", { activeAsset: SOL }).intents.map((i) => i.indicatorOn)).toEqual([false, false]));
});

describe("fibonacci intent", () => {
  it("draw fibonacci on the active market is implemented", () => { const r = resolveIntent("draw fibonacci", { activeAsset: SOL }); expect(r.intents[0]).toMatchObject({ kind: "DRAW_FIBONACCI" }); expect(r.reasons).not.toContain("NOT_IMPLEMENTED"); });
  it("keeps the requested timeframe", () => expect(resolveIntent("draw fib on 4h", { activeAsset: SOL }).intents[0]!.timeframes).toContain("4h"));
});

describe("portfolio stress intent (§5.2 / §10.3)", () => {
  for (const t of ["what if SOL drops 30% and BTC drops 20%", "what if bonk pumps 50%", "what if stablecoins depeg 2%", "stress test my portfolio"]) {
    it(t, () => { const r = resolveIntent(t); expect(r.intents.map((i) => i.kind)).toContain("PORTFOLIO_STRESS"); expect(r.reasons).not.toContain("NOT_IMPLEMENTED"); });
  }
  it("never turns a stress question into an order", () => expect(resolveIntent("what if SOL drops 30%, sell everything").reasons).toContain("EXECUTION_NOT_SUPPORTED"));
});

describe("scanner: liquidity, FDV and trend predicates (§9)", () => {
  it("find Solana tokens with liquidity above $100k and increasing volume", () => {
    const i = resolveIntent("find Solana tokens with liquidity above $100k and increasing volume").intents[0]!;
    expect(i.kind).toBe("SCAN_MARKETS");
    expect(i.filters).toMatchObject([{ metric: "liquidity", op: "gt", value: 100_000, unit: "usd" }]);
    expect(i.trends).toEqual([{ metric: "volume", dir: "up", text: "increasing volume" }]);
  });
  it("fdv and volume both parsed", () => {
    const f = parseFilters("fdv under 5m and volume over 1m").filters.map((x) => [x.metric, x.op, x.value]);
    expect(f).toEqual([["fdv", "lt", 5e6], ["volume24h", "gt", 1e6]]);
  });
  it.each([["volume is rising", "volume", "up"], ["growing holders", "holders", "up"], ["declining volume", "volume", "down"]])("%s", (t, m, d) => expect(parseTrends(t)[0]).toMatchObject({ metric: m, dir: d }));
  it("describe", () => expect(describeTrend({ metric: "volume", dir: "up", text: "" })).toBe("Volume increasing"));
});

describe("execution report intent (§11)", () => {
  for (const t of ["review my last swap", "show my execution costs this week", "compare my swaps", "execution report"]) it(t, () => { const r = resolveIntent(t); expect(r.intents.map((i) => i.kind)).toContain("EXECUTION_REPORT"); expect(r.reasons).not.toContain("NOT_IMPLEMENTED"); });
  it("review is never an order", () => expect(resolveIntent("review my last swap and buy more").reasons).toContain("EXECUTION_NOT_SUPPORTED"));
});

describe("JOURNAL intent (§11)", () => {
  it("routes journal phrasing and keeps execution review separate", () => {
    const k = (t: string) => resolveIntent(t, {}).intents.map((i) => i.kind);
    expect(k("show my trading journal")).toEqual(["JOURNAL"]);
    expect(k("weekly report")).toEqual(["JOURNAL"]);
    expect(k("my trades this week")).toEqual(["JOURNAL"]);
    expect(k("review my last trade")).toEqual(["EXECUTION_REPORT"]);
    expect(resolveIntent("journal", {}).status).not.toBe("NOT_SUPPORTED");
  });
});
