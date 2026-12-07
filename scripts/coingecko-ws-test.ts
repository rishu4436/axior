/**
 * Bounded CoinGecko WebSocket streaming test (owner rule: predefined credit cap; a handshake alone is not evidence).
 *
 * CAP (declared before running): ≤ 2,000 credits (= 20,000 streamed responses at 0.1 credit) AND ≤ 10 minutes wall time.
 * Plan: CGSimplePrice (C1) for bitcoin, solana, bonk + OnchainTrade (G2) for one BONK pool; 2.5 min, then a deliberate
 * client-side disconnect, reconnect with backoff, resubscribe, 2.5 min more. /key read before and 90 s after.
 * Output: docs/evidence/coingecko/websocket-test.json (key redacted; session ids masked).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = resolve(ROOT, "docs/evidence/coingecko/websocket-test.json");
const CAP_RESPONSES = 20_000, CAP_MS = 10 * 60_000, PHASE_MS = 150_000;
const POOL = process.argv[2] ?? "";
function key(): string {
  if (process.env.COINGECKO_API_KEY) return process.env.COINGECKO_API_KEY.trim();
  for (const l of readFileSync(resolve(ROOT, "apps/web/.env.local"), "utf8").split(/\r?\n/)) { const m = l.match(/^\s*COINGECKO_API_KEY\s*=\s*(.*)$/); if (m?.[1]) return m[1].replace(/^['"]|['"]$/g, "").trim(); }
  throw new Error("no key");
}
const KEY = key();
const scrub = (s: string) => s.split(KEY).join("[REDACTED]").replace(/"(uuid|sid)"\s*:\s*"[^"]+"/g, '"$1":"[session]"');
async function keyUsage() {
  const r = await fetch("https://pro-api.coingecko.com/api/v3/key", { headers: { "x-cg-pro-api-key": KEY } });
  const j = (await r.json()) as Record<string, number | string>;
  return { at: new Date().toISOString(), current_total_monthly_calls: j.current_total_monthly_calls, current_remaining_monthly_calls: j.current_remaining_monthly_calls, api_key_current_total_monthly_calls: j.api_key_current_total_monthly_calls };
}
interface Stats { connections: { openedAt: string; closedAt?: string; closeCode?: number; reason: string }[]; control: string[]; c1: number; g2: number; other: number; samples: Record<string, string[]>; c1Lag: number[]; g2Lag: number[]; perCoin: Record<string, number> }
const st: Stats = { connections: [], control: [], c1: 0, g2: 0, other: 0, samples: { C1: [], G2: [] }, c1Lag: [], g2Lag: [], perCoin: {} };
const started = Date.now();
const total = () => st.c1 + st.g2 + st.other;

function session(durationMs: number, label: string): Promise<void> {
  return new Promise((done) => {
    const ws = new WebSocket(`wss://stream.coingecko.com/v1?x_cg_pro_api_key=${encodeURIComponent(KEY)}`);
    const conn = { openedAt: new Date().toISOString(), reason: label } as Stats["connections"][number];
    st.connections.push(conn);
    const send = (o: unknown) => ws.send(JSON.stringify(o));
    const ident = (ch: string) => JSON.stringify({ channel: ch });
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (why: string) => { if (timer) clearTimeout(timer); try { ws.close(1000, why); } catch {} };
    ws.onopen = () => { timer = setTimeout(() => finish("planned"), durationMs); };
    ws.onmessage = (ev) => {
      const raw = String(ev.data);
      let m: Record<string, unknown>; try { m = JSON.parse(raw); } catch { return; }
      if (m.type === "ping" || m.type === "welcome" || m.type === "confirm_subscription" || typeof m.code === "number") {
        if (m.type !== "ping") st.control.push(scrub(raw).slice(0, 200));
        if (m.type === "welcome") { send({ command: "subscribe", identifier: ident("CGSimplePrice") }); if (POOL) send({ command: "subscribe", identifier: ident("OnchainTrade") }); }
        if (m.type === "confirm_subscription" && String(m.identifier).includes("CGSimplePrice")) send({ command: "message", identifier: ident("CGSimplePrice"), data: JSON.stringify({ coin_id: ["bitcoin", "solana", "bonk"], vs_currencies: ["usd"], action: "set_tokens" }) });
        if (m.type === "confirm_subscription" && String(m.identifier).includes("OnchainTrade")) send({ command: "message", identifier: ident("OnchainTrade"), data: JSON.stringify({ "network_id:pool_addresses": [`solana:${POOL}`], action: "set_pools" }) });
        return;
      }
      if (m.c === "C1") { st.c1++; st.perCoin[String(m.i)] = (st.perCoin[String(m.i)] ?? 0) + 1; if (typeof m.t === "number") st.c1Lag.push(Date.now() / 1000 - (m.t as number)); if (st.samples.C1!.length < 4) st.samples.C1!.push(raw.slice(0, 300)); }
      else if (m.c === "G2") { st.g2++; const t = Number(m.T ?? m.t ?? NaN); if (Number.isFinite(t)) st.g2Lag.push(Date.now() / 1000 - (t > 1e12 ? t / 1000 : t)); if (st.samples.G2!.length < 4) st.samples.G2!.push(raw.slice(0, 400)); }
      else st.other++;
      if (total() >= CAP_RESPONSES || Date.now() - started > CAP_MS) finish("cap");
    };
    ws.onerror = () => {};
    ws.onclose = (ev) => { conn.closedAt = new Date().toISOString(); conn.closeCode = ev.code; done(); };
  });
}
const pct = (a: number[], p: number) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return Number(s[Math.min(s.length - 1, Math.floor(p * s.length))]!.toFixed(2)); };
async function main() {
  const before = await keyUsage();
  await session(PHASE_MS, "phase 1");
  const backoff = 1000 + Math.floor(Math.random() * 1000);
  await new Promise((r) => setTimeout(r, backoff));
  if (total() < CAP_RESPONSES && Date.now() - started < CAP_MS) await session(PHASE_MS, `reconnect after ${backoff} ms backoff`);
  const endedAt = new Date().toISOString();
  await new Promise((r) => setTimeout(r, 90_000));
  const after = await keyUsage();
  const responses = total();
  const out = {
    cap: { credits: 2000, responses: CAP_RESPONSES, minutes: 10 }, plan: "C1 bitcoin/solana/bonk + G2 one BONK pool; 2 × 150 s with a reconnect", pool: POOL || null,
    startedAt: new Date(started).toISOString(), endedAt, responses, c1: st.c1, g2: st.g2, other: st.other, perCoin: st.perCoin,
    expectedCreditsAt0_1: Number((responses * 0.1).toFixed(1)),
    keyBefore: before, keyAfter: after,
    keyCounterDelta: Number(after.current_total_monthly_calls) - Number(before.current_total_monthly_calls),
    note: "keyCounterDelta also includes the two /key reads themselves if CoinGecko counts them (the audit suggested it does not) and any concurrent app traffic on the same key.",
    sourceLagSeconds: { c1: { p50: pct(st.c1Lag, 0.5), p95: pct(st.c1Lag, 0.95), n: st.c1Lag.length }, g2: { p50: pct(st.g2Lag, 0.5), p95: pct(st.g2Lag, 0.95), n: st.g2Lag.length } },
    connections: st.connections, control: st.control.slice(0, 20), samples: st.samples,
  };
  const body = scrub(JSON.stringify(out, null, 2));
  if (body.includes(KEY)) throw new Error("redaction failed");
  writeFileSync(OUT, body + "\n");
  console.log(JSON.stringify({ responses, c1: st.c1, g2: st.g2, delta: out.keyCounterDelta, reconnects: st.connections.length - 1 }));
}
main().catch((e) => { console.error(scrub(String(e))); process.exit(1); });
