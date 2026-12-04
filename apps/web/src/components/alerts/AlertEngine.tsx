"use client";
import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { diffAlerts, dispatch, evaluate, type Mark, type NotificationChannel, type RwaState } from "@axior/alerts";
import type { BorrowMarket } from "@axior/lending";
import { api } from "@/lib/api";
import { TRADABLE, isRwa } from "@/lib/assets";
import { useTradablePrices } from "@/lib/hooks";
import { useApp } from "@/store/app";
import { useAlerts } from "@/store/alerts";
import { useRwaIntel } from "@/components/RwaIntel";

/** Browser notifications: opt-in from the Protection settings; only warnings and above. */
const browserChannel: NotificationChannel = {
  id: "browser", label: "Browser notification", minSeverity: "warning",
  deliver: (a, e) => { if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification(`AXIOR ${a.severity === "critical" ? "critical" : "warning"}${e === "escalated" ? " (escalated)" : ""}`, { body: a.title, tag: a.key }); },
};

/** Monitored asset ids by scope: held (demo positions, connected wallet), watched (watchlist), investigated (opened recently). */
export function useMonitorScope() {
  const demo = useApp((s) => s.demo);
  const watchlist = useApp((s) => s.watchlist);
  const investigated = useAlerts((s) => s.investigated);
  const { publicKey } = useWallet();
  const addr = publicKey?.toBase58();
  const wallet = useQuery({ queryKey: ["balances", addr], queryFn: () => api<{ holdings: { assetId: string | null; uiAmountString: string; verified: boolean }[] }>(`/api/v1/wallet/${addr}/balances`), enabled: !!addr, refetchInterval: 60_000 });
  return useMemo(() => {
    const held = new Set<string>();
    for (const [id, h] of Object.entries(demo?.spot ?? {})) if (Number(h.quantity) > 0) held.add(id);
    for (const p of demo?.perps ?? []) if (p.status === "OPEN") held.add(p.assetId);
    for (const l of demo?.loans ?? []) if (l.status === "OPEN") held.add(l.collateralAssetId);
    for (const h of wallet.data?.data.holdings ?? []) if (h.assetId && h.verified && Number(h.uiAmountString) > 0) held.add(h.assetId);
    const watched = TRADABLE.filter((a) => a.coingeckoId && watchlist.includes(a.coingeckoId)).map((a) => a.id);
    return { held: [...held], watched, investigated, walletConnected: !!addr };
  }, [demo, watchlist, investigated, wallet.data, addr]);
}

/** Evaluates the deterministic monitors every 30 s and on data changes. Mounted once in the app shell. Never trades. */
export function AlertEngine() {
  const prices = useTradablePrices();
  const demo = useApp((s) => s.demo);
  const scope = useMonitorScope();
  const hasPerp = !!demo?.perps.some((p) => p.status === "OPEN");
  const hasLoan = !!demo?.loans?.some((l) => l.status === "OPEN");
  const rwaInScope = TRADABLE.some((a) => isRwa(a) && (scope.held.includes(a.id) || scope.watched.includes(a.id) || scope.investigated.includes(a.id)));
  const perps = useQuery({ queryKey: ["perps-markets"], queryFn: () => api<{ markets: { asset: string; longBorrowRatePerHour: string; shortBorrowRatePerHour: string }[] }>("/api/v1/perps/markets"), enabled: hasPerp, refetchInterval: 300_000 });
  const lending = useQuery({ queryKey: ["lending-markets"], queryFn: () => api<{ borrow: BorrowMarket[] }>("/api/v1/lending/markets"), enabled: hasLoan, refetchInterval: 300_000 });
  const rwa = useRwaIntel();
  const rwaEnabled = rwaInScope;

  useEffect(() => {
    const run = () => {
      if (!prices.data) return; // no evaluation before the first price load: avoids a spurious stale-data raise/resolve at startup
      const st = useAlerts.getState();
      const now = Date.now();
      const marks: Record<string, Mark | undefined> = {};
      for (const a of TRADABLE) { const p = a.coingeckoId ? prices.data?.data[a.coingeckoId] : undefined; if (p?.usd && p.lastUpdatedAt) marks[a.id] = { price: p.usd, observedAt: p.lastUpdatedAt }; }
      const perpRates: Parameters<typeof evaluate>[0]["perpRates"] = {};
      for (const m of perps.data?.data.markets ?? []) { const id = TRADABLE.find((a) => a.symbol.toUpperCase() === m.asset)?.id; if (id) perpRates[id] = { long: m.longBorrowRatePerHour, short: m.shortBorrowRatePerHour, observedAt: perps.data!.meta.fetchedAt }; }
      const baseline = { ...st.perpRateBaseline };
      for (const p of demo?.perps ?? []) { const r = perpRates[p.assetId]; if (p.status === "OPEN" && r && !baseline[p.id]) baseline[p.id] = p.side === "LONG" ? r.long : r.short; }
      const loanLiveApr: Parameters<typeof evaluate>[0]["loanLiveApr"] = {};
      for (const l of demo?.loans ?? []) {
        const vault = /vault #(\d+)/.exec(l.market.source)?.[1];
        const m = lending.data?.data.borrow.find((b) => b.venue === "jupiter-lend" && b.id === vault && b.rateKind === "APR");
        if (l.status === "OPEN" && m?.borrowRate != null) loanLiveApr[l.id] = { apr: m.borrowRate, observedAt: m.fetchedAt };
      }
      const rwaStates: RwaState[] = rwaEnabled ? (rwa.data?.data.assets ?? []).map((x) => ({ assetId: x.assetId, symbol: x.symbol, isEquity: !!x.underlying, paused: x.onChain?.paused ?? null, permanentDelegate: x.onChain?.permanentDelegate ?? null, freezeAuthority: x.onChain?.freezeAuthority ?? null, multiplier: x.onChain?.multiplier ?? null, pendingMultiplier: x.onChain?.pendingMultiplier ?? null, referenceStatus: x.reference.status, referenceReason: x.reference.reason })) : [];
      const next = evaluate({ now, marks, demo, perpRates, perpRateBaseline: baseline, loanLiveApr, rwa: rwaStates, scope }, st.thresholds);
      const { active, events } = diffAlerts(st.active, next, now);
      useAlerts.setState({ active, events: [...events, ...st.events].slice(0, 100), perpRateBaseline: baseline, lastEvaluatedAt: now });
      if (st.browserNotify && events.length) void dispatch(events, active, [browserChannel], (k) => useAlerts.getState().muted.includes(k));
    };
    run();
    const t = setInterval(run, 30_000);
    return () => clearInterval(t);
  }, [prices.data, perps.data, lending.data, rwa.data, demo, scope, rwaEnabled]);
  return null;
}
