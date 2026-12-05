import { Dec } from "@axior/financial-engine";

/** Public Hermes host (same API as pyth.dourolabs.app/hermes). Auth is a Bearer API key, never a query param. */
export const HERMES_BASE = "https://hermes.pyth.network";
export const HERMES_USER_AGENT = "Axior/1.0 (+https://axior-app.vercel.app)";

/** Reject a price when the confidence interval is at least this many bps of the price (2%). */
export const MAX_CONF_BPS = 200;

export interface HermesPrice {
  id: string;
  /** Decimal price (price × 10^expo), exact string. */
  price: string;
  conf: string;
  expo: number;
  /** Publication time in unix milliseconds. */
  publishTime: number;
  /** (conf / price) × 10_000. */
  confBps: number;
}

export class HermesError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "HermesError";
  }
}

/** price × 10^expo as Dec. `price` is the integer Pyth payload (string or bigint). */
export function scalePyth(price: string | bigint, expo: number): Dec {
  const p = Dec.from(typeof price === "bigint" ? price.toString() : price);
  if (expo === 0) return p;
  const ten = Dec.from(10n ** BigInt(Math.abs(expo)));
  return expo > 0 ? p.mul(ten) : p.div(ten);
}

export function confBpsOf(price: Dec, conf: Dec): number {
  if (!price.isPositive()) return Number.POSITIVE_INFINITY;
  return Number(conf.div(price).mul("10000").toString(0, "CEIL"));
}

export function acceptConfidence(p: Pick<HermesPrice, "price" | "confBps">, maxBps = MAX_CONF_BPS): boolean {
  return Dec.from(p.price).isPositive() && p.confBps <= maxBps;
}

interface RawParsed {
  id?: unknown;
  price?: { price?: unknown; conf?: unknown; expo?: unknown; publish_time?: unknown };
}

/** Decode the documented Hermes `parsed` array. Unknown or malformed entries are skipped, never invented. */
export function parseHermesLatest(body: unknown): HermesPrice[] {
  const parsed = body && typeof body === "object" && Array.isArray((body as { parsed?: unknown }).parsed)
    ? (body as { parsed: RawParsed[] }).parsed
    : null;
  if (!parsed) throw new HermesError(0, "Hermes response missing parsed prices");
  const out: HermesPrice[] = [];
  for (const row of parsed) {
    const id = typeof row?.id === "string" ? row.id.replace(/^0x/, "").toLowerCase() : "";
    const pr = row?.price;
    if (!id || !pr) continue;
    const priceRaw = String(pr.price ?? "");
    const confRaw = String(pr.conf ?? "");
    const expo = Number(pr.expo);
    const publish = Number(pr.publish_time);
    if (!/^-?\d+$/.test(priceRaw) || !/^\d+$/.test(confRaw) || !Number.isInteger(expo) || !Number.isFinite(publish) || publish <= 0) continue;
    const price = scalePyth(priceRaw, expo);
    const conf = scalePyth(confRaw, expo);
    if (!price.isPositive()) continue;
    out.push({ id, price: price.toString(), conf: conf.toString(), expo, publishTime: publish * 1000, confBps: confBpsOf(price, conf) });
  }
  return out;
}

const ENTITLED_RE = /Not entitled:\s*feed\s+([0-9a-f]{64})/i;

export async function fetchHermesLatest(
  ids: string[],
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ prices: Map<string, HermesPrice>; fetchedAt: number; notEntitled: string[] }> {
  if (!apiKey) throw new HermesError(401, "Hermes API key not configured");
  let pending = [...new Set(ids.map((id) => id.replace(/^0x/, "").toLowerCase()).filter((id) => /^[0-9a-f]{64}$/.test(id)))];
  const notEntitled: string[] = [];
  if (!pending.length) return { prices: new Map(), fetchedAt: Date.now(), notEntitled };
  // A single unentitled id 403s the whole batch; drop those ids and retry. Never log the key or the raw body.
  const maxAttempts = pending.length + 2;
  for (let attempt = 0; attempt < maxAttempts && pending.length; attempt++) {
    const qs = pending.map((id) => `ids[]=${id}`).join("&") + "&parsed=true";
    const r = await fetchImpl(`${HERMES_BASE}/v2/updates/price/latest?${qs}`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json", "User-Agent": HERMES_USER_AGENT },
    });
    if (r.ok) {
      const prices = parseHermesLatest(await r.json());
      return { prices: new Map(prices.map((p) => [p.id, p])), fetchedAt: Date.now(), notEntitled };
    }
    let body = "";
    try { body = await r.text(); } catch { body = ""; }
    const denied = [...body.matchAll(/Not entitled:\s*feed\s+([0-9a-f]{64})/gi)].map((m) => m[1]!.toLowerCase());
    if (r.status === 403 && denied.length) {
      for (const id of denied) if (pending.includes(id) && !notEntitled.includes(id)) notEntitled.push(id);
      pending = pending.filter((id) => !denied.includes(id));
      continue;
    }
    const cf = /error-1010|Access denied/i.test(body);
    const msg = r.status === 401 ? "Hermes unauthorized" : cf ? "Hermes blocked by CDN (bot check)" : r.status === 403 ? "Hermes forbidden" : `Hermes HTTP ${r.status}`;
    throw new HermesError(r.status, msg);
  }
  return { prices: new Map(), fetchedAt: Date.now(), notEntitled };
}
