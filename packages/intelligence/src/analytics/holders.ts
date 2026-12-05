import { finding, m, toNum, unavailable, type Finding, type SourceRef } from "../envelope";

export interface Holder { rank: number; address: string; label: string | null; amount: number | null; pct: number | null; usd: number | null }
export function parseTopHolders(raw: any): { holders: Holder[]; updatedAt: string | null } {
  const a = raw?.data?.attributes ?? {};
  const holders = (Array.isArray(a.holders) ? a.holders : []).map((h: any) => ({ rank: Number(h.rank), address: String(h.address), label: h.label ?? null, amount: toNum(h.amount), pct: toNum(h.percentage), usd: toNum(h.value) }));
  return { holders, updatedAt: a.last_updated_at ?? null };
}

/** Concentration from CoinGecko top holders and the token-info distribution buckets. */
export function concentration(subject: string, top: { holders: Holder[]; updatedAt: string | null } | null, info: any | null, sources: SourceRef[]): Finding {
  const dist = info?.data?.attributes?.holders ?? null;
  const buckets = dist?.distribution_percentage ?? null;
  const hs = top?.holders ?? [];
  if (!hs.length && !buckets) return unavailable("holders.concentration", subject, "Holder concentration", "EMPTY", "CoinGecko on-chain top holders + token info", "No holder data for this token.", sources);
  const pcts = hs.map((h) => h.pct ?? 0);
  const sumTop = (n: number) => (pcts.length >= n ? pcts.slice(0, n).reduce((a, b) => a + b, 0) : null);
  const hhiTop = pcts.reduce((s, p) => s + (p / 100) ** 2, 0) * 10_000;
  const labelled = hs.filter((h) => h.label).length;
  const value = {
    holderCount: toNum(dist?.count), top1Pct: pcts[0] ?? null, top10Pct: toNum(buckets?.top_10) ?? sumTop(10), top11to20Pct: toNum(buckets?.["11_20"]), top21to40Pct: toNum(buckets?.["21_40"]), restPct: toNum(buckets?.rest),
    hhiTopHolders: hs.length ? hhiTop : null, listed: hs.length, labelled, updatedAt: top?.updatedAt ?? dist?.last_updated ?? null,
  };
  return finding({
    kind: "holders.concentration", subject, title: "Holder concentration", value, availability: hs.length && buckets ? "AVAILABLE" : "PARTIAL", sources: sources.map((s) => ({ ...s, sourceTimestamp: value.updatedAt })),
    method: "Distribution buckets from CoinGecko token info (top 10 / 11–20 / 21–40 / rest). HHI over the listed top holders = Σ(share²) × 10,000 (partial HHI: only listed holders).",
    caveats: ["Top accounts include exchange, protocol and pool vaults; high concentration is not necessarily one owner.", `Labels from CoinGecko where available (${labelled} of ${hs.length}); unlabelled ≠ individual.`],
    metrics: [m("Holders", value.holderCount, "count"), m("Top 1", value.top1Pct, "pct"), m("Top 10", value.top10Pct, "pct"), m("11–20", value.top11to20Pct, "pct"), m("21–40", value.top21to40Pct, "pct"), m("Rest", value.restPct, "pct"), m("Partial HHI", value.hhiTopHolders, "count")],
    table: { columns: ["#", "Address", "Label", "Share %", "USD"], rows: hs.slice(0, 20).map((h) => [h.rank, h.address, h.label ?? "unknown", h.pct, h.usd != null ? Math.round(h.usd) : null]) },
  });
}

/** Holder-count history from `/holders_chart`. */
export function holderGrowth(subject: string, raw: any, source: SourceRef): Finding {
  const pts: [number, number][] = (raw?.data?.attributes?.token_holders_list ?? []).map((r: any) => [Date.parse(r[0]), Number(r[1])] as [number, number]).filter((r: [number, number]) => Number.isFinite(r[0]) && Number.isFinite(r[1])).sort((a: [number, number], b: [number, number]) => a[0] - b[0]);
  if (pts.length < 2) return unavailable("holders.growth", subject, "Holder count history", "EMPTY", "CoinGecko /holders_chart", "Fewer than two holder-count points.", [source]);
  const lastP = pts[pts.length - 1]!;
  const at = (days: number) => { const t = lastP[0] - days * 86400_000; const p = [...pts].reverse().find((x) => x[0] <= t); return p ?? null; };
  const chg = (days: number) => { const p = at(days); return p ? { abs: lastP[1] - p[1], pct: ((lastP[1] / p[1]) - 1) * 100 } : null; };
  const d7 = chg(7), d30 = chg(30);
  return finding({
    kind: "holders.growth", subject, title: "Holder count history", value: { latest: lastP[1], latestAt: new Date(lastP[0]).toISOString(), change7d: d7, change30d: d30, points: pts.length, from: new Date(pts[0]![0]).toISOString() },
    availability: d30 ? "AVAILABLE" : "PARTIAL", sources: [{ ...source, sourceTimestamp: new Date(lastP[0]).toISOString() }],
    method: "CoinGecko holders chart (daily points). Change = latest − value at or before N days earlier.",
    caveats: ["Holder count counts non-zero token accounts' owners as reported by CoinGecko; airdrops and dust inflate it.", ...(d30 ? [] : ["History shorter than 30 days."])],
    metrics: [m("Holders", lastP[1], "count"), m("7d change", d7?.abs ?? null, "count"), m("7d %", d7?.pct ?? null, "pct"), m("30d change", d30?.abs ?? null, "count"), m("30d %", d30?.pct ?? null, "pct")],
    series: [{ label: "Holders", unit: "count", points: pts }],
  });
}

/**
 * Accumulation / distribution among the largest holders between two AXIOR-collected snapshots of the top-holder list.
 * Without two snapshots the finding is NOT_COLLECTED (CoinGecko serves only the current list).
 */
export function holderDeltas(subject: string, prev: { at: string; holders: Holder[] } | null, curr: { at: string; holders: Holder[] }, source: SourceRef): Finding {
  if (!prev) return unavailable("holders.deltas", subject, "Top-holder accumulation / distribution", "NOT_COLLECTED", "Difference of two top-holder snapshots", "Needs an earlier AXIOR snapshot of the top-holder list; collection starts once persistent storage is configured.", [source]);
  const before = new Map(prev.holders.map((h) => [h.address, h.amount ?? 0]));
  const rows = curr.holders.map((h) => ({ address: h.address, label: h.label, delta: (h.amount ?? 0) - (before.get(h.address) ?? 0), isNew: !before.has(h.address) }));
  const exited = prev.holders.filter((h) => !curr.holders.some((c) => c.address === h.address)).map((h) => h.address);
  const acc = rows.filter((r) => r.delta > 0).length, dist = rows.filter((r) => r.delta < 0).length;
  return finding({
    kind: "holders.deltas", subject, title: "Top-holder accumulation / distribution", value: { from: prev.at, to: curr.at, accumulating: acc, distributing: dist, newEntrants: rows.filter((r) => r.isNew).length, exited: exited.length, rows },
    availability: "AVAILABLE", sources: [source], method: "Token amount change per address between two top-holder snapshots; addresses entering or leaving the list are counted separately.",
    caveats: ["Only the listed top holders are compared; movement below the list is invisible.", "Transfers between a holder's own accounts look like distribution + accumulation."],
    metrics: [m("Accumulating", acc, "count"), m("Distributing", dist, "count"), m("New in list", rows.filter((r) => r.isNew).length, "count"), m("Left list", exited.length, "count")],
    table: { columns: ["Address", "Label", "Δ tokens", "New"], rows: rows.filter((r) => r.delta !== 0).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 15).map((r) => [r.address, r.label ?? "unknown", r.delta, r.isNew ? "yes" : ""]) },
  });
}

/** CoinGecko top traders (Analyst+). Coverage is token-specific: e.g. BONK returns 404. */
export function topTraders(subject: string, raw: any, source: SourceRef): Finding {
  const list: any[] = raw?.data?.attributes?.traders ?? [];
  if (!list.length) return unavailable("smart.top_traders", subject, "Top traders (CoinGecko)", "EMPTY", "CoinGecko /top_traders", "No traders returned.", [source]);
  const rows = list.slice(0, 20).map((t) => ({ address: String(t.address), label: t.label ?? null, type: t.type ?? null, realizedPnlUsd: toNum(t.realized_pnl_usd), unrealizedPnlUsd: toNum(t.unrealized_pnl_usd), buys: toNum(t.total_buy_count), sells: toNum(t.total_sell_count), buyUsd: toNum(t.total_buy_usd), sellUsd: toNum(t.total_sell_usd) }));
  return finding({
    kind: "smart.top_traders", subject, title: "Top traders (CoinGecko)", value: { traders: rows }, availability: "AVAILABLE", sources: [source],
    method: "CoinGecko on-chain top traders for the token, ordered by realized PnL as provided (CoinGecko methodology and window).",
    caveats: ["Historical profitability does not predict future results; this is not a signal.", "Labels and types only where CoinGecko provides them; unlabelled ≠ individual."],
    table: { columns: ["Address", "Label", "Realized PnL", "Unrealized PnL", "Buys", "Sells"], rows: rows.map((r) => [r.address, r.label ?? r.type ?? "unknown", r.realizedPnlUsd != null ? Math.round(r.realizedPnlUsd) : null, r.unrealizedPnlUsd != null ? Math.round(r.unrealizedPnlUsd) : null, r.buys, r.sells]) },
  });
}
