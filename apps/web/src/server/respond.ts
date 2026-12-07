import "server-only";
import { NextResponse } from "next/server";
import { CoinGeckoError, type CgEnvelope } from "@axior/coingecko";

export interface ApiMeta {
  source: string;
  fetchedAt: number;
  cacheStatus?: string;
  plan?: string;
  freshnessPolicy?: string;
  notes?: string[];
}

export function ok<T>(data: T, meta: ApiMeta, init?: { sMaxAge?: number }) {
  return NextResponse.json({ ok: true, data, meta }, { headers: { "cache-control": `public, s-maxage=${init?.sMaxAge ?? 30}, stale-while-revalidate=60` } });
}

export function fromCg<T, R>(env: CgEnvelope<T>, map: (d: T) => R, freshnessPolicy: string, notes?: string[]) {
  return ok(map(env.data), { source: `coingecko:${env.endpoint}`, fetchedAt: env.fetchedAt, cacheStatus: env.cacheStatus, plan: env.plan, freshnessPolicy, notes });
}

export function fail(e: unknown, fallbackStatus = 502) {
  if (e instanceof CoinGeckoError) {
    const status = e.code === "PLAN_RESTRICTED" ? 402 : e.code === "RATE_LIMITED" || e.code === "LOCAL_BUDGET" || e.code === "BUDGET" ? 429 : e.code === "BAD_REQUEST" ? 400 : e.code === "NOT_FOUND" ? 404 : e.code === "AUTH_FAILURE" ? 503 : 502;
    return NextResponse.json({ ok: false, error: { code: e.code, message: e.message, source: "coingecko" } }, { status, headers: { "cache-control": "no-store" } });
  }
  const message = e instanceof Error ? e.message : "Unexpected error";
  return NextResponse.json({ ok: false, error: { code: "ERROR", message } }, { status: fallbackStatus, headers: { "cache-control": "no-store" } });
}

export function badRequest(message: string) {
  return NextResponse.json({ ok: false, error: { code: "BAD_REQUEST", message } }, { status: 400, headers: { "cache-control": "no-store" } });
}
