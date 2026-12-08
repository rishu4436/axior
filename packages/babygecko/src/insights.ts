/** Rank and de-duplicate proactive observations for the collapsed bubble (foreground only; no background monitoring). */
export interface Insight { id: string; page: string; assetId: string | null; priority: "high" | "normal" | "low"; text: string; at: number }

export const LOW_PRIORITY_COOLDOWN_MS = 10 * 60_000;
const RANK = { high: 3, normal: 2, low: 1 } as const;

export function dedupeKey(i: Insight, bucketMs = LOW_PRIORITY_COOLDOWN_MS): string {
  return `${i.id}|${i.page}|${i.assetId ?? "-"}|${Math.floor(i.at / bucketMs)}`;
}

/**
 * Pick at most one insight to surface. Dismissed ids never return; a low/normal-priority insight shown within the
 * cooldown is not repeated; a high-priority (material risk) insight surfaces once until dismissed.
 */
export function pickInsight(cands: Insight[], seen: Record<string, number>, dismissed: string[], now: number): Insight | null {
  const live = cands.filter((c) => !dismissed.includes(c.id)).filter((c) => { const last = seen[c.id]; if (last == null) return true; return c.priority === "high" ? true : now - last >= LOW_PRIORITY_COOLDOWN_MS || now - last < 1000; });
  live.sort((a, b) => RANK[b.priority] - RANK[a.priority] || b.at - a.at);
  return live[0] ?? null;
}
