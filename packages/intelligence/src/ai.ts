import type { Finding } from "./envelope";

/**
 * Phase 5: optional AI interpretation. Disabled unless a provider is configured, either on the server (AI_* env) or by the user
 * per request (their own key, held in their browser and never stored or logged by AXIOR). Core intelligence never depends on it.
 *
 * Guarantees enforced in code, not only in the prompt:
 *  - The model only receives findings AXIOR computed server-side (client-supplied findings are never trusted).
 *  - Every number in the answer must match a number present in those findings (with rounding tolerance), and every citation
 *    must reference a supplied finding id. Otherwise the answer is withheld (`verifyAnswer`).
 *  - User-supplied endpoints are restricted to an HTTPS allow-list of OpenAI-compatible providers (no SSRF to arbitrary hosts).
 */

export interface AiConfig { baseUrl: string; apiKey: string; model: string; origin: "server" | "user" }
export const USER_AI_HOSTS = ["api.openai.com", "openrouter.ai", "api.groq.com", "api.x.ai", "api.mistral.ai", "api.together.xyz", "api.deepseek.com", "generativelanguage.googleapis.com"] as const;

export function resolveAiConfig(
  env: { AI_PROVIDER?: string; AI_BASE_URL?: string; AI_API_KEY?: string; AI_MODEL?: string },
  user?: { baseUrl?: string | null; apiKey?: string | null; model?: string | null } | null,
): { config: AiConfig | null; reason: string } {
  if (user?.apiKey) {
    let u: URL;
    try { u = new URL(user.baseUrl || "https://api.openai.com/v1"); } catch { return { config: null, reason: "Your AI base URL is not a valid URL." }; }
    if (u.protocol !== "https:" || !(USER_AI_HOSTS as readonly string[]).includes(u.hostname)) return { config: null, reason: `Base URL host must be one of: ${USER_AI_HOSTS.join(", ")} (HTTPS).` };
    if (!user.model || !/^[\w.:/-]{1,100}$/.test(user.model)) return { config: null, reason: "Enter a model name for your provider." };
    return { config: { baseUrl: u.toString().replace(/\/$/, ""), apiKey: user.apiKey, model: user.model, origin: "user" }, reason: "user-provided credentials" };
  }
  if (env.AI_PROVIDER === "openai-compatible" && env.AI_BASE_URL && env.AI_API_KEY && env.AI_MODEL) {
    return { config: { baseUrl: env.AI_BASE_URL.replace(/\/$/, ""), apiKey: env.AI_API_KEY, model: env.AI_MODEL, origin: "server" }, reason: "server provider" };
  }
  return { config: null, reason: "No AI model provider is configured. Deterministic findings remain fully available." };
}

/** Compact, citation-ready view of findings for the model (no raw provider payloads). */
export function groundingContext(findings: Finding[]) {
  return findings.map((f) => ({
    id: f.id.slice(0, 8), title: f.title, subject: f.subject, availability: f.availability, summary: f.summary ?? null,
    metrics: (f.metrics ?? []).filter((x) => x.value != null).map((x) => ({ label: x.label, value: x.value, unit: x.unit })),
    caveats: f.caveats.slice(0, 3), sources: f.sources.map((s) => `${s.provider} ${s.endpoint}${s.sourceTimestamp ? ` @ ${s.sourceTimestamp}` : s.fetchedAt ? ` fetched ${s.fetchedAt}` : ""}`),
    tableHead: f.table ? { columns: f.table.columns, rows: f.table.rows.slice(0, 5) } : undefined,
  }));
}

export const SYSTEM_PROMPT = [
  "You explain AXIOR's deterministic market findings to a trader. Rules:",
  "1. Use ONLY the findings provided. Never introduce a number, price, date or fact that is not in them.",
  "2. Cite every claim with the finding id in square brackets, e.g. [3fa2b1c0].",
  "3. If a finding's availability is not AVAILABLE or PARTIAL, say the data is unavailable; do not guess.",
  "4. No trading advice, no predictions, no price targets. Describe, compare and explain caveats only.",
  "5. At most 180 words. Plain language.",
].join("\n");

export function buildMessages(findings: Finding[], question: string) {
  return [
    { role: "system" as const, content: SYSTEM_PROMPT },
    { role: "user" as const, content: `Findings (JSON):\n${JSON.stringify(groundingContext(findings))}\n\nQuestion: ${question.slice(0, 500)}` },
  ];
}

/** All numbers (as finite floats) that appear anywhere in the findings: values, metrics, tables, summaries, caveats, timestamps. */
export function allowedNumbers(findings: Finding[]): number[] {
  const out: number[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || v == null) return;
    if (typeof v === "number") { if (Number.isFinite(v)) out.push(v); return; }
    if (typeof v === "string") { for (const n of extractNumbers(v)) out.push(n); return; }
    if (Array.isArray(v)) { for (const x of v.slice(0, 200)) walk(x, depth + 1); return; }
    if (typeof v === "object") for (const x of Object.values(v as object)) walk(x, depth + 1);
  };
  for (const f of findings) walk({ v: f.value, m: f.metrics, t: f.table, s: f.summary, c: f.caveats, src: f.sources, title: f.title }, 0);
  return out;
}

/** Numbers written in prose: 1,234.5 · 12% · $3.4M · 250k · -0.7 (suffixes scaled). Citation ids and list markers excluded by the caller. */
export function extractNumbers(s: string): number[] {
  const res: number[] = [];
  for (const m of s.matchAll(/-?\$?\d[\d,]*(?:\.\d+)?\s*(k|K|m|M|bn|B|b)?\b/g)) {
    const raw = m[0].replace(/[$,\s]/g, "").replace(/(k|K|m|M|bn|B|b)$/, "");
    let n = Number(raw);
    if (!Number.isFinite(n)) continue;
    const suf = m[1];
    if (suf === "k" || suf === "K") n *= 1e3; else if (suf === "m" || suf === "M") n *= 1e6; else if (suf === "bn" || suf === "B" || suf === "b") n *= 1e9;
    res.push(n);
  }
  return res;
}

const close = (a: number, b: number) => {
  if (a === b) return true;
  const scale = Math.max(Math.abs(a), Math.abs(b));
  // Allow rounding to ~2 significant figures for large numbers and ±0.05 absolute for small ones.
  return Math.abs(a - b) <= Math.max(0.05, scale * 0.02);
};

export interface Verification { ok: boolean; citations: string[]; unknownCitations: string[]; unverifiedNumbers: number[] }

/** Deterministic post-check: withhold any answer containing a number not grounded in the findings or citing unknown ids. */
export function verifyAnswer(answer: string, findings: Finding[]): Verification {
  const ids = new Set(findings.map((f) => f.id.slice(0, 8)));
  const citations = [...answer.matchAll(/\[([0-9a-f]{6,16})\]/g)].map((m) => m[1]!.slice(0, 8));
  const unknownCitations = citations.filter((c) => !ids.has(c));
  const prose = answer.replace(/\[[0-9a-f]{6,16}\]/g, " ").replace(/^\s*\d+[.)]\s/gm, " ");
  const allowed = allowedNumbers(findings);
  const smallOk = (n: number) => Number.isInteger(n) && Math.abs(n) <= 10; // counting words like "3 findings", "top 10"
  const unverifiedNumbers = extractNumbers(prose).filter((n) => !smallOk(n) && !allowed.some((a) => close(a, n) || close(a, Math.abs(n)) || close(Math.abs(a), n)));
  return { ok: unknownCitations.length === 0 && unverifiedNumbers.length === 0 && citations.length > 0, citations, unknownCitations, unverifiedNumbers };
}

/** One OpenAI-compatible chat completion. The key is sent only to the configured host and never logged. */
export async function callModel(cfg: AiConfig, messages: ReturnType<typeof buildMessages>, fetchImpl: typeof fetch = fetch, timeoutMs = 25_000): Promise<string> {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(`${cfg.baseUrl}/chat/completions`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` }, body: JSON.stringify({ model: cfg.model, messages, temperature: 0, max_tokens: 400 }), signal: ctrl.signal });
    const text = await r.text();
    if (!r.ok) throw Object.assign(new Error(`AI provider returned HTTP ${r.status}`), { status: r.status === 401 || r.status === 403 ? 401 : 502 });
    const j = JSON.parse(text) as { choices?: { message?: { content?: string } }[] };
    const c = j.choices?.[0]?.message?.content;
    if (typeof c !== "string" || !c.trim()) throw new Error("AI provider returned no content");
    return c.trim();
  } finally { clearTimeout(t); }
}
