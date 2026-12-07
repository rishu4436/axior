/**
 * Fixed-window submit rate limiter (per key, per server instance). Vercel may run several instances, so the effective
 * global limit is a multiple of this; it bounds abuse of the broadcast endpoint, it is not a spend control (every
 * transaction is signed by its owner's wallet and capped per transaction).
 */
export class RateLimiter {
  private hits = new Map<string, { start: number; n: number }>();
  constructor(private readonly limit: number, private readonly windowMs = 60_000) {}
  take(key: string, now = Date.now()): { ok: boolean; retryAfterS: number } {
    const w = this.hits.get(key);
    if (!w || now - w.start >= this.windowMs) {
      this.hits.set(key, { start: now, n: 1 });
      if (this.hits.size > 5000) for (const k of [...this.hits.keys()].slice(0, 2500)) this.hits.delete(k);
      return { ok: true, retryAfterS: 0 };
    }
    if (w.n >= this.limit) return { ok: false, retryAfterS: Math.ceil((w.start + this.windowMs - now) / 1000) };
    w.n++;
    return { ok: true, retryAfterS: 0 };
  }
}
