import "server-only";
import { getJupiterOrder, getJupiterBuild, type QuoteRequest, type NormalizedQuote, type JupiterBuild } from "@axior/solana";
import { ctx } from "./context";

/**
 * Server-side Jupiter gateway. Keyless Jupiter allows 0.5 RPS (developers.jup.ag
 * rate-limits doc), so requests are serialized with a minimum spacing and
 * identical quote-only requests are shared for 4 seconds.
 */
const g = globalThis as unknown as { __jupQ?: { last: number; chain: Promise<unknown>; cache: Map<string, { at: number; p: Promise<NormalizedQuote> }> } };
const state = (g.__jupQ ??= { last: 0, chain: Promise.resolve(), cache: new Map() });

export function jupiterOrder(req: QuoteRequest): Promise<NormalizedQuote> {
  const key = JSON.stringify(req);
  const now = Date.now();
  const hit = state.cache.get(key);
  if (!req.taker && hit && now - hit.at < 4000) return hit.p;
  const minGap = ctx().env.JUPITER_API_KEY ? 1050 : 2100;
  const run = state.chain.then(async () => {
    const wait = state.last + minGap - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    state.last = Date.now();
    return getJupiterOrder(req, { apiKey: ctx().env.JUPITER_API_KEY });
  });
  state.chain = run.catch(() => undefined);
  if (!req.taker) state.cache.set(key, { at: now, p: run });
  if (state.cache.size > 200) state.cache.clear();
  return run;
}

/** Serialized through the same keyless-rate queue as /order. */
export function jupiterBuild(req: QuoteRequest & { taker: string }): Promise<JupiterBuild> {
  const minGap = ctx().env.JUPITER_API_KEY ? 1050 : 2100;
  const run = state.chain.then(async () => {
    const wait = state.last + minGap - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    state.last = Date.now();
    return getJupiterBuild(req, { apiKey: ctx().env.JUPITER_API_KEY });
  });
  state.chain = run.catch(() => undefined);
  return run;
}
