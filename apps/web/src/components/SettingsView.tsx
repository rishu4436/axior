"use client";
import { useState } from "react";
import { useApp } from "@/store/app";
import { useHydrated } from "@/lib/hooks";
import { Panel, Segmented } from "@/components/ui";
import { AiProviderSettings } from "@/components/AiProviderSettings";

function Row({ label, desc, children }: { label: string; desc?: string; children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 last:border-0"><div><div className="text-[13px]">{label}</div>{desc && <div className="text-[11px] text-fg-3">{desc}</div>}</div>{children}</div>;
}

export function SettingsView() {
  const h = useHydrated();
  const s = useApp();
  const [done, setDone] = useState<string | null>(null);
  if (!h) return null;
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-3 lg:p-6">
      <h1 className="text-[16px] font-semibold">Settings</h1>
      <Panel title="Appearance">
        <Row label="Theme"><Segmented label="Theme" value={s.theme} onChange={s.setTheme} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }]} /></Row>
        <Row label="Density" desc="Compact tightens tables and panels for large screens"><Segmented label="Density" value={s.density} onChange={s.setDensity} options={[{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }]} /></Row>
      </Panel>
      <Panel title="Workspace">
        <Row label="Default trading mode" desc="Live mode reads real quotes and simulates; it never signs or broadcasts in this build"><Segmented label="Mode" value={s.mode} onChange={s.setMode} options={[{ value: "demo", label: "Demo" }, { value: "live", label: "Live" }]} /></Row>
        <Row label="Terminal layout" desc="Restores panels, chart type, timeframe and indicators"><button onClick={() => { s.resetWorkspace(); setDone("Layout reset"); }} className="rounded-md border border-line px-3 py-1.5 text-[12px] hover:bg-hover">Reset layout</button></Row>
        <Row label="Demo account" desc="Archives the current ledger and starts fresh with virtual USDC">
          <div className="flex gap-1">{["10000", "50000", "100000"].map((b) => <button key={b} onClick={() => { s.resetDemo(b); setDone(`Demo reset to ${Number(b).toLocaleString()} USDC`); }} className="num rounded-md border border-line px-2.5 py-1.5 text-[12px] hover:bg-hover">{Number(b) / 1000}k</button>)}</div>
        </Row>
      </Panel>
      <Panel title="AI explanations (optional)"><AiProviderSettings /></Panel>
      <Panel title="Data & privacy">
        <Row label="Where your data lives" desc="Demo account, watchlist and layout are stored in this browser only. AXIOR's API keys stay on the server and are never sent to the browser. An optional AI key you add above stays in this browser."><span className="text-[11px] text-fg-3">Local storage</span></Row>
      </Panel>
      {done && <p role="status" className="text-[12px] text-pos">{done}</p>}
    </div>
  );
}
