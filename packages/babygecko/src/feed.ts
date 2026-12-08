/**
 * Personal feed planning (§8): which assets' news to read, in priority order — holdings, then watchlist, then explicit recent
 * research. Stablecoins are not news targets; a stablecoin-only holder gets stablecoin facts, and no speculative assets are suggested.
 */
export type FeedReason = "holding" | "watchlist" | "recent";
export interface FeedTarget { assetId: string; reason: FeedReason }
export interface FeedPlan { targets: FeedTarget[]; stablesOnly: boolean; heldStables: string[]; omitted: number }

export function planFeed(input: { holdings: string[]; watchlist: string[]; recent: string[]; stableIds: ReadonlySet<string>; max?: number }): FeedPlan {
  const max = input.max ?? 5, seen = new Set<string>(), all: FeedTarget[] = [];
  const add = (ids: string[], reason: FeedReason) => { for (const id of ids) if (!seen.has(id) && !input.stableIds.has(id)) { seen.add(id); all.push({ assetId: id, reason }); } };
  add(input.holdings, "holding"); add(input.watchlist, "watchlist"); add(input.recent, "recent");
  const heldStables = [...new Set(input.holdings.filter((id) => input.stableIds.has(id)))];
  const stablesOnly = heldStables.length > 0 && !input.holdings.some((id) => !input.stableIds.has(id)) && all.length === 0;
  return { targets: all.slice(0, max), stablesOnly, heldStables, omitted: Math.max(0, all.length - max) };
}

/** Record an explicitly researched asset (most recent first, capped). */
export function pushRecent(list: string[], assetId: string, cap = 8): string[] {
  return [assetId, ...list.filter((x) => x !== assetId)].slice(0, cap);
}
