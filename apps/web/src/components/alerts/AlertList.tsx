"use client";
import Link from "next/link";
import { BellOff, Bell } from "lucide-react";
import type { Alert } from "@axior/alerts";
import { useAlerts } from "@/store/alerts";
import { Badge } from "@/components/ui";

const tone = { critical: "neg", warning: "warn", info: "neutral" } as const;

export function AlertItem({ a, onNavigate }: { a: Alert; onNavigate?: () => void }) {
  const muted = useAlerts((s) => s.muted.includes(a.key));
  const toggleMute = useAlerts((s) => s.toggleMute);
  return (
    <li className={`border-t border-line/70 py-2 first:border-t-0 ${muted ? "opacity-60" : ""}`} data-alert={a.kind} data-severity={a.severity}>
      <div className="flex items-start gap-2">
        <Badge tone={tone[a.severity]}>{a.severity}</Badge>
        <div className="min-w-0 flex-1">
          <p className="font-medium text-fg">{a.title}</p>
          <p className="mt-0.5 text-fg-3">{a.detail}</p>
          <p className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-fg-3">
            <span>{a.classification === "PAPER" ? "Demo position" : "Live data"} · {a.scope}</span>
            {a.link && <Link href={a.link} onClick={onNavigate} className="text-brand-fg">Review</Link>}
          </p>
        </div>
        <button aria-label={muted ? "Unmute alert" : "Mute alert"} title={muted ? "Unmute (notify again)" : "Mute notifications for this alert"} onClick={() => toggleMute(a.key)} className="rounded p-1 text-fg-3 hover:bg-hover hover:text-fg">{muted ? <Bell size={13} /> : <BellOff size={13} />}</button>
      </div>
    </li>
  );
}

export function useActiveAlerts() {
  const active = useAlerts((s) => s.active);
  const order = { critical: 0, warning: 1, info: 2 } as const;
  return Object.values(active).sort((a, b) => order[a.severity] - order[b.severity] || a.key.localeCompare(b.key));
}
