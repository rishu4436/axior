"use client";
import { useEffect, useState } from "react";

/**
 * The user's own AI provider credentials (optional, phase 5). Stored only in this browser's local storage and sent only to AXIOR's own
 * same-origin /api/v1/intelligence/explain endpoint, which uses them for one request and never stores or logs them.
 */
export interface UserAiKeys { baseUrl: string; model: string; apiKey: string }
const KEY = "axior.ai.v1";
export const AI_HOSTS = [
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { label: "Groq", baseUrl: "https://api.groq.com/openai/v1" },
  { label: "xAI", baseUrl: "https://api.x.ai/v1" },
  { label: "Mistral", baseUrl: "https://api.mistral.ai/v1" },
  { label: "Together", baseUrl: "https://api.together.xyz/v1" },
  { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1" },
  { label: "Google (OpenAI-compatible)", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" },
] as const;

export function readAiKeys(): UserAiKeys | null {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "null"); return v && typeof v.apiKey === "string" && v.apiKey ? v : null; } catch { return null; }
}
export function saveAiKeys(k: UserAiKeys) { localStorage.setItem(KEY, JSON.stringify(k)); window.dispatchEvent(new Event("axior-ai-keys")); }
export function clearAiKeys() { localStorage.removeItem(KEY); window.dispatchEvent(new Event("axior-ai-keys")); }
export function useAiKeys(): UserAiKeys | null {
  const [k, setK] = useState<UserAiKeys | null>(null);
  useEffect(() => { const f = () => setK(readAiKeys()); f(); window.addEventListener("axior-ai-keys", f); window.addEventListener("storage", f); return () => { window.removeEventListener("axior-ai-keys", f); window.removeEventListener("storage", f); }; }, []);
  return k;
}
export const aiHeaders = (k: UserAiKeys | null): Record<string, string> => (k ? { "x-axior-ai-key": k.apiKey, "x-axior-ai-base-url": k.baseUrl, "x-axior-ai-model": k.model } : {});
