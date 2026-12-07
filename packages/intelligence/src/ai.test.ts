import { describe, expect, it, vi } from "vitest";
import { buildMessages, callModel, extractNumbers, resolveAiConfig, verifyAnswer } from "./ai";
import { finding, m, type SourceRef } from "./envelope";

const S: SourceRef = { provider: "coingecko", endpoint: "/coins/solana", fetchedAt: "2026-12-07T09:00:00.000Z" };
const f1 = finding({ kind: "fundamentals.snapshot", subject: "sol", title: "Market fundamentals", value: { price: 62.87 }, availability: "AVAILABLE", sources: [S], method: "m", caveats: [], metrics: [m("Price", 62.87, "usd"), m("Market cap", 37_340_000_000, "usd"), m("30d", -30.31, "pct")] });
const f2 = finding({ kind: "liquidity.dex", subject: "sol", title: "DEX liquidity", value: null, availability: "AVAILABLE", sources: [S], method: "m", caveats: ["Reserves are not depth."], metrics: [m("Pools", 20, "count")] });
const F = [f1, f2];
const id = (f: { id: string }) => f.id.slice(0, 8);

describe("AI interpretation (P5): disabled by default", () => {
  it("no server env and no user key → not configured", () => {
    expect(resolveAiConfig({}, null).config).toBeNull();
    expect(resolveAiConfig({ AI_PROVIDER: "openai-compatible", AI_BASE_URL: "https://x.example/v1" }, null).config).toBeNull(); // incomplete
  });
  it("server provider only when fully configured", () => {
    const c = resolveAiConfig({ AI_PROVIDER: "openai-compatible", AI_BASE_URL: "https://llm.example/v1/", AI_API_KEY: "k", AI_MODEL: "m" }, null).config!;
    expect(c).toMatchObject({ baseUrl: "https://llm.example/v1", origin: "server" });
  });
  it("user credentials: HTTPS allow-listed hosts only (no SSRF), model required, take precedence", () => {
    expect(resolveAiConfig({}, { apiKey: "k", baseUrl: "http://api.openai.com/v1", model: "x" }).config).toBeNull();
    expect(resolveAiConfig({}, { apiKey: "k", baseUrl: "https://169.254.169.254/v1", model: "x" }).config).toBeNull();
    expect(resolveAiConfig({}, { apiKey: "k", baseUrl: "https://evil.example/v1", model: "x" }).config).toBeNull();
    expect(resolveAiConfig({}, { apiKey: "k", baseUrl: "https://api.openai.com/v1" }).config).toBeNull();
    const c = resolveAiConfig({ AI_PROVIDER: "openai-compatible", AI_BASE_URL: "https://llm.example/v1", AI_API_KEY: "s", AI_MODEL: "m" }, { apiKey: "u", baseUrl: "https://openrouter.ai/api/v1", model: "a/b" }).config!;
    expect(c).toMatchObject({ origin: "user", baseUrl: "https://openrouter.ai/api/v1", model: "a/b" });
  });
});

describe("AI interpretation (P5): grounding and verification", () => {
  it("prompt contains only AXIOR findings, with short ids for citation", () => {
    const msgs = buildMessages(F, "What stands out?");
    expect(msgs[0]!.content).toMatch(/Never introduce a number/);
    expect(msgs[1]!.content).toContain(id(f1));
    expect(msgs[1]!.content).toContain("62.87");
  });
  it("number extraction handles $, %, commas and k/M/B suffixes", () => {
    expect(extractNumbers("price $62.87, cap $37.34B, down -30.31% and 1,200 pools, 250k")).toEqual([62.87, 37_340_000_000, -30.31, 1200, 250_000]);
  });
  it("grounded, cited answer passes (rounded values allowed)", () => {
    const v = verifyAnswer(`SOL trades at $62.87 [${id(f1)}] with a market cap near $37.3B [${id(f1)}], down 30.3% over 30 days. There are 20 pools [${id(f2)}].`, F);
    expect(v).toMatchObject({ ok: true, unverifiedNumbers: [], unknownCitations: [] });
  });
  it("an invented number is withheld", () => {
    const v = verifyAnswer(`SOL could reach $90 [${id(f1)}].`, F);
    expect(v.ok).toBe(false);
    expect(v.unverifiedNumbers).toEqual([90]);
  });
  it("unknown citations or no citations are withheld", () => {
    expect(verifyAnswer("Liquidity looks fine [deadbeef].", F).ok).toBe(false);
    expect(verifyAnswer("Liquidity looks fine.", F).ok).toBe(false);
  });
});

describe("AI interpretation (P5): provider call", () => {
  it("sends the key only as a bearer header to the configured host and returns content", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: " ok " } }] }), { status: 200 }));
    const out = await callModel({ baseUrl: "https://api.openai.com/v1", apiKey: "sk-test", model: "m", origin: "user" }, buildMessages(F, "q"), fetchImpl as unknown as typeof fetch);
    expect(out).toBe("ok");
    const [url, init] = fetchImpl.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer sk-test");
    expect(JSON.parse(String(init.body)).temperature).toBe(0);
  });
  it("provider errors never echo the key or the response body", async () => {
    const fetchImpl = vi.fn(async () => new Response("invalid key sk-test", { status: 401 }));
    const err = await callModel({ baseUrl: "https://api.openai.com/v1", apiKey: "sk-test", model: "m", origin: "user" }, buildMessages(F, "q"), fetchImpl as unknown as typeof fetch).then(() => null, (e: unknown) => e as Error & { status: number });
    if (!err) throw new Error("expected an error");
    expect(err.message).toBe("AI provider returned HTTP 401");
    expect(err.status).toBe(401);
  });
});
