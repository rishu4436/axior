import { SEVERITY_RANK, type Alert, type Severity } from "./types";

/** A delivery target. In-app and browser notifications ship; webhook/email/push channels implement the same interface. */
export interface NotificationChannel {
  id: string;
  label: string;
  minSeverity: Severity;
  deliver(alert: Alert, event: "raised" | "escalated"): void | Promise<void>;
}

export interface AlertEvent { key: string; event: "raised" | "escalated" | "resolved"; severity: Severity; title: string; at: number }

/**
 * Diff the previous active set against a fresh evaluation. A condition notifies once when raised and again only
 * when its severity escalates; a resolved condition is recorded but never re-notified until it is raised again.
 */
export function diffAlerts(prev: Record<string, Alert>, next: Alert[], now: number): { active: Record<string, Alert>; events: AlertEvent[] } {
  const active: Record<string, Alert> = {};
  const events: AlertEvent[] = [];
  for (const a of next) {
    active[a.key] = a;
    const p = prev[a.key];
    if (!p) events.push({ key: a.key, event: "raised", severity: a.severity, title: a.title, at: now });
    else if (SEVERITY_RANK[a.severity] > SEVERITY_RANK[p.severity]) events.push({ key: a.key, event: "escalated", severity: a.severity, title: a.title, at: now });
  }
  for (const k of Object.keys(prev)) if (!active[k]) events.push({ key: k, event: "resolved", severity: prev[k]!.severity, title: prev[k]!.title, at: now });
  return { active, events };
}

export async function dispatch(events: AlertEvent[], active: Record<string, Alert>, channels: NotificationChannel[], muted: (key: string) => boolean): Promise<{ channel: string; key: string; ok: boolean; error?: string }[]> {
  const results: { channel: string; key: string; ok: boolean; error?: string }[] = [];
  for (const e of events) {
    if (e.event === "resolved" || muted(e.key)) continue;
    const a = active[e.key];
    if (!a) continue;
    for (const c of channels) {
      if (SEVERITY_RANK[a.severity] < SEVERITY_RANK[c.minSeverity]) continue;
      try { await c.deliver(a, e.event); results.push({ channel: c.id, key: a.key, ok: true }); }
      catch (err) { results.push({ channel: c.id, key: a.key, ok: false, error: (err as Error).message }); }
    }
  }
  return results;
}
