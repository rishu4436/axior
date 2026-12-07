import "server-only";
import { buildMessages, callModel, resolveAiConfig, verifyAnswer, type Finding } from "@axior/intelligence";
import { ctx } from "@/server/context";
import { researchTab, type Tab } from "./research";

export type ExplainStatus = "ANSWERED" | "WITHHELD" | "NOT_CONFIGURED" | "INVALID_CONFIG" | "PROVIDER_ERROR" | "NO_FINDINGS";
export interface ExplainResult {
  status: ExplainStatus;
  reason: string;
  answer: string | null;
  citations: { id: string; title: string; kind: string }[];
  unverifiedNumbers: number[];
  provider: { origin: "server" | "user"; model: string; host: string } | null;
  findingsUsed: number;
  generatedAt: string;
}

/**
 * Optional AI explanation of findings AXIOR computed itself (phase 5). The model never sees client-supplied data, and an answer that
 * contains an ungrounded number or cites an unknown finding is withheld. Credentials supplied by the user are used for this one
 * request only and are never stored, logged or echoed back.
 */
export async function explainFindings(assetId: string, tab: Tab, question: string, user: { baseUrl?: string | null; apiKey?: string | null; model?: string | null } | null): Promise<ExplainResult> {
  const now = new Date().toISOString();
  const base = { answer: null, citations: [], unverifiedNumbers: [], findingsUsed: 0, generatedAt: now };
  const { config, reason } = resolveAiConfig(ctx().env, user);
  if (!config) return { ...base, status: user?.apiKey ? "INVALID_CONFIG" : "NOT_CONFIGURED", reason, provider: null };
  const provider = { origin: config.origin, model: config.model, host: new URL(config.baseUrl).hostname };
  const r = await researchTab(assetId, tab);
  const usable: Finding[] = (r.findings as Finding[]).filter((f) => f.availability === "AVAILABLE" || f.availability === "PARTIAL" || f.availability === "STALE");
  if (!usable.length) return { ...base, status: "NO_FINDINGS", reason: "No available findings to explain on this tab.", provider };
  let answer: string;
  try { answer = await callModel(config, buildMessages(usable, question)); }
  catch (e) { return { ...base, status: "PROVIDER_ERROR", reason: (e as Error).name === "AbortError" ? "The AI provider timed out." : (e as Error).message, provider, findingsUsed: usable.length }; }
  const v = verifyAnswer(answer, usable);
  const byId = new Map(usable.map((f) => [f.id.slice(0, 8), f]));
  const citations = [...new Set(v.citations)].filter((c) => byId.has(c)).map((c) => ({ id: c, title: byId.get(c)!.title, kind: byId.get(c)!.kind }));
  if (!v.ok) {
    const why = v.unverifiedNumbers.length ? `it contained values not present in the findings (${v.unverifiedNumbers.slice(0, 5).join(", ")})` : v.unknownCitations.length ? "it cited findings that were not supplied" : "it did not cite any finding";
    return { ...base, status: "WITHHELD", reason: `The model's answer was withheld because ${why}.`, citations, unverifiedNumbers: v.unverifiedNumbers, provider, findingsUsed: usable.length };
  }
  return { ...base, status: "ANSWERED", reason: "Every number and citation was checked against AXIOR's findings.", answer, citations, provider, findingsUsed: usable.length };
}
