"use client";
import { useEffect, useState } from "react";
import { AI_HOSTS, clearAiKeys, readAiKeys, saveAiKeys } from "@/lib/ai-keys";

/** Settings → AI explanations (optional). The key never leaves this browser except to AXIOR's own explain endpoint. */
export function AiProviderSettings() {
  const [baseUrl, setBaseUrl] = useState<string>(AI_HOSTS[0].baseUrl);
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [saved, setSaved] = useState<boolean>(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { const k = readAiKeys(); if (k) { setBaseUrl(k.baseUrl); setModel(k.model); setSaved(true); } }, []);
  return (
    <div className="space-y-2 px-4 py-3 text-[12px]" data-testid="ai-settings">
      <p className="text-[11px] text-fg-3">Optional. AXIOR works fully without AI. With your own OpenAI-compatible key, the research workspace can explain its findings in plain language. Answers cite findings and are withheld if they contain any number AXIOR did not compute. The key is stored in this browser only and is sent only to AXIOR&apos;s explain endpoint for each request. It is never saved on the server. Anyone with access to this browser profile can read it.</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="flex flex-col gap-0.5 text-fg-3">Provider
          <select value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className="rounded border border-line bg-raised px-2 py-1 text-fg" data-testid="ai-provider">
            {AI_HOSTS.map((h) => <option key={h.baseUrl} value={h.baseUrl}>{h.label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-fg-3">Model<input value={model} onChange={(e) => setModel(e.target.value)} placeholder="e.g. gpt-4o-mini" className="rounded border border-line bg-raised px-2 py-1 text-fg" data-testid="ai-model" /></label>
        <label className="flex flex-col gap-0.5 text-fg-3">API key<input value={apiKey} onChange={(e) => setApiKey(e.target.value)} type="password" autoComplete="off" placeholder={saved ? "•••••• saved (enter to replace)" : "sk-…"} className="rounded border border-line bg-raised px-2 py-1 text-fg" data-testid="ai-key" /></label>
      </div>
      <div className="flex gap-2">
        <button type="button" disabled={!model.trim() || (!apiKey.trim() && !saved)} onClick={() => { const prev = readAiKeys(); const key = apiKey.trim() || prev?.apiKey || ""; if (!key) return; saveAiKeys({ baseUrl, model: model.trim(), apiKey: key }); setApiKey(""); setSaved(true); setMsg("AI provider saved in this browser"); }} className="rounded-md border border-line px-3 py-1.5 hover:bg-hover disabled:opacity-40" data-testid="ai-save">Save</button>
        {saved && <button type="button" onClick={() => { clearAiKeys(); setSaved(false); setModel(""); setMsg("AI provider removed from this browser"); }} className="rounded-md border border-line px-3 py-1.5 text-neg hover:bg-hover" data-testid="ai-clear">Remove</button>}
        {msg && <span role="status" className="self-center text-[11px] text-pos">{msg}</span>}
      </div>
    </div>
  );
}
