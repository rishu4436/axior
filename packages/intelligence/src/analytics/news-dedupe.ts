/**
 * Headline de-duplication and syndication clustering (BabyGecko Core spec §8). Pure, client-safe.
 * Same story = same canonical URL, or the same normalized headline, or near-identical headlines (token Jaccard ≥ 0.8)
 * posted within 48 hours of each other. A cluster counts as ONE story: syndicated copies are not independent facts.
 */
export interface NewsItemIn { title: string; publisher: string; postedAt: string | null; url: string; type?: string; assetIds?: string[] }
export interface NewsCluster<T extends NewsItemIn = NewsItemIn> {
  /** Earliest-posted item of the cluster (ties: first in input order). */
  lead: T;
  /** Other outlets/URLs carrying the same story. */
  alsoReportedBy: { publisher: string; url: string; postedAt: string | null }[];
  size: number;
  /** Union of assetIds across the cluster (when items carry them). */
  assetIds: string[];
}

const TRACKING = /^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src|cmpid|guccounter|amp)$/i;

/** Canonical URL: https, lowercase host without www., no fragment, tracking params removed, sorted query, no trailing slash, no /amp suffix. */
export function canonicalUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, "").replace(/^amp\./, "").replace(/^m\./, "");
    const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
    const path = u.pathname.replace(/\/amp\/?$/i, "").replace(/\/+$/, "") || "/";
    return `https://${host}${path}${params.length ? `?${new URLSearchParams(params).toString()}` : ""}`;
  } catch { return null; }
}

/** Normalized headline: lowercase, trailing " - Publisher" / " | Publisher" removed, punctuation stripped, whitespace collapsed. */
export function normalizeTitle(title: string, publisher?: string): string {
  // Syndication prefix in capitals ("THE BLOCK: …", "REUTERS - …") names the original outlet, not the story.
  let t = title.normalize("NFKC").trim().replace(/^[A-Z][A-Z0-9 .&']{1,24}\s*[:\-–—]\s+/, "").toLowerCase();
  if (publisher) { const p = publisher.toLowerCase().trim(); for (const sep of [" - ", " | ", " — ", " – "]) if (t.endsWith(sep + p)) t = t.slice(0, -(sep.length + p.length)); }
  return t.replace(/[’'"“”‘]/g, "").replace(/[^\p{L}\p{N}$%.]+/gu, " ").replace(/\s+/g, " ").trim();
}

const STOP = new Set(["the", "a", "an", "of", "to", "in", "on", "for", "and", "as", "at", "is", "by", "with", "its", "from"]);
/** Light suffix stemming so "approves"/"approved"/"approving" compare equal. */
const stem = (w: string) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, "") : w);
const tokens = (t: string) => new Set(t.split(" ").filter((w) => w && !STOP.has(w)).map(stem));
function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let i = 0; for (const x of a) if (b.has(x)) i++;
  return i / (a.size + b.size - i);
}
const ms = (s: string | null) => (s ? Date.parse(s) : NaN);

export function dedupeNews<T extends NewsItemIn>(items: T[], opts: { windowHours?: number; similarity?: number } = {}): NewsCluster<T>[] {
  const win = (opts.windowHours ?? 48) * 3600_000, sim = opts.similarity ?? 0.8;
  const clusters: { c: NewsCluster<T>; urls: Set<string>; titles: Set<string>; toks: Set<string>[]; times: number[] }[] = [];
  items.forEach((it) => {
    const url = canonicalUrl(it.url), nt = normalizeTitle(it.title, it.publisher), tk = tokens(nt), t = ms(it.postedAt);
    if (!nt && !url) return;
    const near = (times: number[]) => !Number.isFinite(t) || times.some((x) => !Number.isFinite(x) || Math.abs(x - t) <= win);
    const hit = clusters.find((k) => (url && k.urls.has(url)) || (nt && k.titles.has(nt) && near(k.times)) || (tk.size >= 4 && near(k.times) && k.toks.some((o) => jaccard(o, tk) >= sim)));
    if (!hit) { clusters.push({ c: { lead: it, alsoReportedBy: [], size: 1, assetIds: [...(it.assetIds ?? [])] }, urls: new Set(url ? [url] : []), titles: new Set(nt ? [nt] : []), toks: [tk], times: [t] }); return; }
    const k = hit;
    if (url) k.urls.add(url); if (nt) k.titles.add(nt); k.toks.push(tk); k.times.push(t);
    k.c.size++;
    for (const a of it.assetIds ?? []) if (!k.c.assetIds.includes(a)) k.c.assetIds.push(a);
    const leadT = ms(k.c.lead.postedAt);
    const sameUrl = url != null && canonicalUrl(k.c.lead.url) === url;
    if (Number.isFinite(t) && (!Number.isFinite(leadT) || t < leadT)) { if (!sameUrl) k.c.alsoReportedBy.push({ publisher: k.c.lead.publisher, url: k.c.lead.url, postedAt: k.c.lead.postedAt }); k.c.lead = it; }
    else if (!sameUrl && !k.c.alsoReportedBy.some((x) => canonicalUrl(x.url) === url)) k.c.alsoReportedBy.push({ publisher: it.publisher, url: it.url, postedAt: it.postedAt });
  });
  return clusters.map((k) => k.c).sort((a, b) => (ms(b.lead.postedAt) || 0) - (ms(a.lead.postedAt) || 0));
}
