"use client";
import { GeckoMark } from "./GeckoMark";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { Mic, MicOff, SendHorizontal } from "lucide-react";
import { byRegistryId, toRef, chartIntervalFor, VOICE_ACTIVE, VOICE_DISCLOSURE, VOICE_LABEL, voiceLang, voiceReducer, pushRecent, type PageKind, type VoiceEvent, type VoiceState } from "@axior/babygecko";
import { useAlerts } from "@/store/alerts";
import { useLastBacktest } from "@/store/strategy";
import { useApp } from "@/store/app";
import { useBabyGecko, type ChatMsg, type ChatButton } from "@/store/babygecko";
import { useWorkspaceCtx } from "@/store/workspace";
import { answer } from "./chat";
import { useDispatch } from "./dispatch";
import { when, currentChart, useActiveChart } from "./data";

type SR = { start: () => void; stop: () => void; abort: () => void; lang: string; interimResults: boolean; continuous: boolean; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null; onspeechend?: (() => void) | null };
function speechCtor(): (new () => SR) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Plain text only: assistant output is rendered as text nodes, never as HTML. */
function Msg({ m, current, onButton, onChip }: { m: ChatMsg; current: boolean; onButton: (b: ChatButton) => void; onChip: (t: string) => void }) {
  if (m.role === "user") return <li className="ml-8 rounded-lg bg-brand-soft px-2.5 py-1.5 text-fg" data-testid="bg-chat-user">{m.text}</li>;
  const ev = (m.lines ?? []).filter((l) => l.source);
  return (
    <li className="mr-4 space-y-1.5 rounded-lg border border-line bg-raised px-2.5 py-2" data-testid="bg-chat-answer" data-status={m.status}>
      {!current && <p className="text-[10px] font-medium uppercase tracking-wide text-warn" data-testid="bg-chat-previous">Previous topic: {m.topic} (asked on an earlier view) · {when(m.at)}</p>}
      {m.text && <p className="font-medium text-fg">{m.text}</p>}
      {(m.lines ?? []).length > 0 && <ul className="space-y-1">{m.lines!.map((l, i) => <li key={i} className="leading-relaxed text-fg-2">{l.text}{l.source && <span className="ml-1 text-[10px] text-fg-3">— {l.source.provider} · {when(l.source.at)}{l.source.url && <> · <a href={l.source.url} target="_blank" rel="noopener noreferrer" className="text-brand-fg hover:underline">source</a></>}</span>}</li>)}</ul>}
      {m.table && (
        <div className="overflow-x-auto"><table className="w-full text-[11px]" data-testid="bg-chat-table"><thead><tr>{m.table.head.map((h) => <th key={h} className="px-1 py-0.5 text-left font-medium text-fg-3">{h}</th>)}</tr></thead>
          <tbody>{m.table.rows.map((r, i) => <tr key={i} className="border-t border-line/60">{r.map((c, j) => <td key={j} className="num px-1 py-0.5 text-fg-2">{c}</td>)}</tr>)}</tbody></table></div>
      )}
      {(m.notes ?? []).map((n, i) => <p key={i} className="text-[11px] text-fg-3" data-testid="bg-chat-note">{n}</p>)}
      {(m.buttons ?? []).length > 0 && <div className="flex flex-wrap gap-1">{m.buttons!.map((b) => <button key={b.label} onClick={() => onButton(b)} data-testid={b.testId ?? "bg-chat-action"} className="rounded-md border border-brand/50 bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand-fg hover:bg-brand/20">{b.label}</button>)}</div>}
      {(ev.length > 0 || m.method || (m.caveats ?? []).length > 0) && (
        <details className="text-[10px] text-fg-3" data-testid="bg-chat-evidence"><summary className="cursor-pointer hover:text-fg">Sources, method &amp; caveats</summary>
          <ul className="mt-1 space-y-0.5">{ev.map((l, i) => <li key={i}>{l.source!.provider}: {l.source!.endpoint} · {when(l.source!.at)}</li>)}</ul>
          {m.method && <p className="mt-1">Method: {m.method}</p>}
          {(m.caveats ?? []).map((c, i) => <p key={i} className="mt-0.5">Caveat: {c}</p>)}
        </details>
      )}
      {(m.chips ?? []).length > 0 && <div className="flex flex-wrap gap-1 pt-0.5">{m.chips!.map((c) => <button key={c} onClick={() => onChip(c)} className="rounded-full border border-line px-2 py-0.5 text-[11px] text-fg-2 hover:text-fg" data-testid="bg-chat-chip">{c}</button>)}</div>}
    </li>
  );
}

export function ChatTab({ page, assetId, suggestions }: { page: PageKind; assetId: string | null; suggestions: string[] }) {
  const chat = useBabyGecko((s) => s.chat);
  const push = useBabyGecko((s) => s.push);
  const qc = useQueryClient();
  const dispatch = useDispatch();
  const { publicKey } = useWallet();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [voice, setVoice] = useState<VoiceState>("idle");
  const vev = (e: VoiceEvent) => setVoice((s) => voiceReducer(s, e));
  const listening = VOICE_ACTIVE(voice);
  const [speechOk, setSpeechOk] = useState(false);
  const rec = useRef<SR | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const pinnedBottom = useRef(true);
  useEffect(() => setSpeechOk(!!speechCtor()), []);
  // The mic never outlives its view: page hidden, tab closed, navigation (new context) or unmount all abort recognition.
  useEffect(() => {
    const off = () => { if (rec.current) { rec.current.abort(); rec.current = null; } };
    const vis = () => { if (document.visibilityState === "hidden") off(); };
    document.addEventListener("visibilitychange", vis); window.addEventListener("pagehide", off);
    return () => { document.removeEventListener("visibilitychange", vis); window.removeEventListener("pagehide", off); };
  }, []);
  useEffect(() => { const el = list.current; if (el && pinnedBottom.current) el.scrollTop = el.scrollHeight; }, [chat.length, busy]);
  useEffect(() => () => rec.current?.abort(), []);

  const ctxKey = useWorkspaceCtx((s) => `${s.session}:${s.version}`);
  // Navigating away (new context version) or closing the panel cancels in-flight chat data requests.
  const inflight = useRef<AbortController | null>(null);
  useEffect(() => () => { inflight.current?.abort(); if (rec.current) { rec.current.abort(); rec.current = null; } }, [ctxKey]);
  const curTopic = assetId ? byRegistryId(assetId)?.symbol ?? "General" : null;
  const canPlan=useActiveChart(s=>!!s.current&&s.current.assetId===assetId);
  const prompts=canPlan?["Generate a plan",...suggestions]:suggestions;
  const send = async (raw: string) => {
    const t = raw.trim();
    if (!t || busy) return;
    const w = useWorkspaceCtx.getState();
    const app = useApp.getState();
    const prevMsg = [...useBabyGecko.getState().chat].reverse().find((m) => m.role === "assistant" && m.topic !== "General");
    const prev = prevMsg ? byRegistryId(prevMsg.topic.toLowerCase()) : undefined;
    const lastAns = [...useBabyGecko.getState().chat].reverse().find((m) => m.role === "assistant");
    push({ id: `u${Date.now()}`, role: "user", text: t.slice(0, 2000) + (t.length > 2000 ? "…" : ""), at: Date.now(), topic: curTopic ?? "General", contextVersion: w.version, ctxKey: `${w.session}:${w.version}` });
    setText(""); setNotice(null);
    const action=currentChart(assetId)?.planRef.current;
    const target=t.match(/ for ([\w.-]+)[!?]?$/i)?.[1]?.toLowerCase();
    const localTarget=target && [curTopic,assetId,currentChart(assetId)?.data.coinId].some(v=>v?.toLowerCase()===target);
    const prompt=localTarget?t.slice(0,t.toLowerCase().lastIndexOf(" for ")):t;
    const request=/^(?:please )?(?:generate|make|create|show|build|give me)(?: me)? (?:a |the )?(?:trade |trading )?plan(?: for (?:this chart|this token|this market))?[.!?]?$/i.test(prompt);
    const explain=/^(?:explain (?:the |this |my )?(?:trade )?plan|why (?:this plan|these levels|no (?:valid )?setup))[.!?]?$/i.test(t);
    if(action&&(request||explain)){
      push({id:"p"+Date.now(),role:"assistant",topic:curTopic??"General",at:Date.now(),contextVersion:w.version,ctxKey:w.session+":"+w.version,...action(explain)});
      return;
    }
    setBusy("Reading data");
    const ac = new AbortController(); inflight.current = ac;
    const r = await answer(t, { signal: ac.signal, version: w.version, page, marketId: assetId, chartTf: currentChart(assetId)?.timeframe ?? chartIntervalFor(app.workspace.days, !!app.workspace.hourly), mode: app.mode, demo: app.demo, walletAddr: publicKey?.toBase58() ?? null, receipts: app.receipts, watchlist: app.watchlist, feedRecent: useBabyGecko.getState().feedRecent, feedMuted: useBabyGecko.getState().feedMuted, levelWatches: Object.keys(useAlerts.getState().levelWatches), lastBacktest: useLastBacktest.getState().last, ...(prev ? { previousAsset: toRef(prev) } : {}), ...(lastAns?.kinds?.length && lastAns.ctxKey === `${w.session}:${w.version}` ? { previousKinds: lastAns.kinds } : {}) }, qc);
    if (inflight.current === ac) inflight.current = null;
    setBusy(null);
    if (r.aborted || ac.signal.aborted) { setNotice("You moved to another view, so that request was cancelled. Ask again here."); return; }
    push({ ...r.msg, ctxKey: `${w.session}:${w.version}` });
    if (r.researched?.length) { let rec = useBabyGecko.getState().feedRecent; for (const id of [...r.researched].reverse()) rec = pushRecent(rec, id); useBabyGecko.getState().set({ feedRecent: rec }); }
    // Apply chart/UI actions only if the same context is still on screen.
    if (useWorkspaceCtx.getState().version === w.version) for (const a of r.autoApply) { const c = await dispatch(a); if (!c.ok) setNotice(`Not applied: ${c.detail}`); }
    else if (r.autoApply.length) setNotice("You moved to another view while BabyGecko was working, so nothing was applied to this chart.");
  };
  const onButton = async (b: ChatButton) => { const c = await dispatch(b.action, { explicit: true }); setNotice(c.ok ? null : c.reason === "STALE_CONTEXT" ? "That answer was for an earlier view. Ask again here to apply it." : `Not available: ${c.detail}`); };
  const mic = () => {
    const C = speechCtor();
    if (!C) { vev({ type: "UNSUPPORTED" }); return; }
    if (listening) { rec.current?.stop(); vev({ type: "STOP" }); return; }
    const r = new C(); rec.current = r;
    r.lang = voiceLang(navigator.language); r.interimResults = true; r.continuous = false;
    r.onresult = (e) => { let s = "", fin = false; for (let i = 0; i < e.results.length; i++) { s += e.results[i]![0]!.transcript; fin = e.results[i]!.isFinal; } setText(s); vev({ type: "RESULT", final: fin }); };
    r.onspeechend = () => vev({ type: "SPEECH_END" });
    r.onerror = (e) => vev({ type: "ERROR", error: e.error });
    r.onend = () => { if (rec.current === r) rec.current = null; vev({ type: "END" }); };
    vev({ type: "START" });
    try { r.start(); } catch { vev({ type: "ERROR", error: "start-failed" }); }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="babygecko-chat">
      <ul ref={list} onScroll={(e) => { const el = e.currentTarget; pinnedBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3 text-[12px]" aria-live="polite" aria-label="BabyGecko conversation">
        {chat.length === 0 && (
          <li className="gecko-welcome">
            <GeckoMark size={74} />
            <h3>What are you watching?</h3>
            <p>Explore {curTopic && curTopic !== "General" ? curTopic : "market"} risk, compare liquidity or check your demo portfolio.</p>
            <div className="grid gap-2 text-left">{prompts.slice(0, 3).map((s) => <button key={s} type="button" disabled={!!busy} onClick={() => void send(s)}>{s}<span aria-hidden>↗</span></button>)}</div>
          </li>
        )}
        {chat.map((m) => <Msg key={m.id} m={m} current={m.ctxKey === ctxKey} onButton={onButton} onChip={(c) => void send(c)} />)}
        {busy && <li className="flex items-center gap-2 text-fg-3" data-testid="bg-chat-busy" role="status"><span className="h-2 w-2 animate-pulse rounded-full bg-brand motion-reduce:animate-none" />{busy}…</li>}
      </ul>
      {notice && <p className="border-t border-line px-3 py-1 text-[11px] text-warn" data-testid="bg-chat-notice">{notice}</p>}
      {voice !== "idle" && (
        <div className="flex items-start gap-2 border-t border-line px-3 py-1 text-[11px]" role="status" data-testid="bg-voice-status" data-state={voice}>
          {listening && <span className="mt-1 h-2 w-2 shrink-0 animate-pulse rounded-full bg-neg motion-reduce:animate-none" aria-hidden />}
          <span className={voice === "denied" || voice === "error" || voice === "unsupported" ? "text-warn" : "text-fg-2"}>{VOICE_LABEL[voice]}{listening && <span className="block text-[10px] text-fg-3" data-testid="bg-voice-disclosure">{VOICE_DISCLOSURE}</span>}</span>
          {!listening && <button type="button" onClick={() => setVoice("idle")} className="ml-auto text-fg-3 hover:text-fg" aria-label="Dismiss voice status">×</button>}
        </div>
      )}
      <div className={chat.length ? "flex gap-1 overflow-x-auto border-t border-line px-3 py-1.5" : "hidden"}>{prompts.slice(0, 4).map((s) => <button key={s} onClick={() => void send(s)} className="shrink-0 rounded-full border border-line px-2 py-0.5 text-[11px] text-fg-2 hover:text-fg" data-testid="bg-chat-suggestion">{s}</button>)}</div>
      <form onSubmit={(e) => { e.preventDefault(); void send(text); }} className="flex items-end gap-1.5 border-t border-line px-3 py-2">
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={32768} aria-label="Message BabyGecko" placeholder={`e.g. draw ${curTopic && curTopic !== "General" ? curTopic : "SOL"} support and resistance, then show RSI`} data-testid="bg-chat-input"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(text); } }}
          className="min-h-[40px] min-w-0 flex-1 resize-none rounded-md border border-line bg-raised px-2 py-1.5 text-[12px] outline-none focus:border-brand" />
        <button type="button" onClick={mic} aria-disabled={!speechOk} aria-pressed={listening} aria-label={speechOk ? (listening ? "Stop voice input" : "Voice input") : "Voice input is not supported in this browser"} title={speechOk ? `Voice input. ${VOICE_DISCLOSURE}` : "Voice input is not supported in this browser"} data-testid="bg-chat-mic"
          className={`grid h-9 w-9 place-items-center rounded-md border border-line ${listening ? "border-neg text-neg" : "text-fg-3 hover:text-fg"} ${speechOk ? "" : "opacity-40"}`}>{listening ? <MicOff size={15} /> : <Mic size={15} />}</button>
        <button type="submit" disabled={!text.trim() || !!busy} aria-label="Send" data-testid="bg-chat-send" className="grid h-9 w-9 place-items-center rounded-md bg-brand text-white disabled:opacity-40"><SendHorizontal size={15} /></button>
      </form>
    </div>
  );
}
