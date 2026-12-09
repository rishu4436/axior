import { Dec } from "@axior/financial-engine";
import { loanHealthFactor, loanLiquidationPrice, loanLtv, perpLiquidationPrice, type DemoAccount } from "@axior/paper-trading";
import { levelTriggers, type LevelWatch } from "./levels";
import { usEquitySessionOpen } from "./marketHours";
import { DEFAULT_THRESHOLDS, type Alert, type Mark, type RwaState, type Scope, type Thresholds } from "./types";

export interface MonitorInput {
  now: number;
  /** Current marks by AXIOR asset id. */
  marks: Record<string, Mark | undefined>;
  demo: DemoAccount | null;
  /** Live Jupiter Perps borrow rates (fraction per hour) by asset id. */
  perpRates: Record<string, { long: string; short: string; observedAt: number } | undefined>;
  /** First rate observed for each open perp position (fraction per hour); kept by the caller. */
  perpRateBaseline: Record<string, string | undefined>;
  /** Live borrow APR for each open demo loan's market, keyed by loan id. */
  loanLiveApr: Record<string, { apr: number; observedAt: number } | undefined>;
  rwa: RwaState[];
  /** Asset ids by scope. Held should include demo positions and connected-wallet balances. */
  scope: { held: string[]; watched: string[]; investigated: string[] };
  /** Level watches turned on in BabyGecko (in-app while open). */
  levels?: LevelWatch[];
}

const pct = (x: number, dp = 2) => `${(x * 100).toFixed(dp)}%`;

/** Which scope an asset is monitored under (strongest first), or null when it is out of scope. */
export function scopeOf(assetId: string, s: MonitorInput["scope"]): Scope | null {
  if (s.held.includes(assetId)) return "held";
  if (s.watched.includes(assetId)) return "watched";
  if (s.investigated.includes(assetId)) return "investigated";
  return null;
}

/**
 * Deterministic position and asset monitoring. Pure: the same input always yields the same alerts.
 * Never places, modifies or cancels anything; every alert links to a page where the user can review.
 */
export function evaluate(input: MonitorInput, th: Thresholds = DEFAULT_THRESHOLDS): Alert[] {
  const out: Alert[] = [];
  const { now, demo } = input;
  const fresh = (assetId: string): Mark | null => {
    const m = input.marks[assetId];
    return m && m.price > 0 && now - m.observedAt <= th.markMaxAgeMs ? m : null;
  };
  const stale = new Set<string>();
  const needMark = (assetId: string, symbol: string) => {
    const m = fresh(assetId);
    if (!m && !stale.has(assetId)) {
      stale.add(assetId);
      const raw = input.marks[assetId];
      out.push({ key: `DATA_STALE:${assetId}`, kind: "DATA_STALE", severity: "warning", assetId, symbol, scope: "held", classification: "LIVE_DATA",
        title: `${symbol}: no fresh price, risk checks paused`,
        detail: raw ? `Last price is ${Math.round((now - raw.observedAt) / 60_000)} min old (limit ${th.markMaxAgeMs / 60_000} min). Liquidation and collateral checks for ${symbol} are skipped until a fresh price arrives.` : `No price available. Liquidation and collateral checks for ${symbol} are skipped.`,
        evidence: { lastObservedAt: raw?.observedAt ?? null, maxAgeMs: th.markMaxAgeMs }, observedAt: now });
    }
    return m;
  };

  for (const p of demo?.perps ?? []) {
    if (p.status !== "OPEN") continue;
    const link = `/trade/${p.assetId}`;
    const m = needMark(p.assetId, p.symbol);
    const margin = Dec.from(p.collateral).add(Dec.from(p.fundingAccrued));
    if (m) {
      const liq = perpLiquidationPrice(p);
      if (liq) {
        const mark = m.price;
        const dist = p.side === "LONG" ? (mark - liq.toNumber()) / mark : (liq.toNumber() - mark) / mark;
        const sev = dist <= th.liqDistanceCritical ? "critical" : dist <= th.liqDistanceWarn ? "warning" : null;
        if (sev) out.push({ key: `LIQUIDATION_RISK:${p.id}`, kind: "LIQUIDATION_RISK", severity: sev, assetId: p.assetId, symbol: p.symbol, positionId: p.id, scope: "held", classification: "PAPER",
          title: `${p.symbol} ${p.side.toLowerCase()} perp is ${pct(Math.max(0, dist), 1)} from liquidation`,
          detail: `Mark ${mark} vs estimated liquidation ${liq.toString(4)} (demo margin ${margin.toString(2)} incl. accrued financing).`,
          evidence: { mark, liquidationPrice: liq.toString(6), distance: dist, warnAt: th.liqDistanceWarn, criticalAt: th.liqDistanceCritical }, observedAt: now, link });
      }
      const r = input.perpRates[p.assetId];
      if (r) {
        const hourly = Dec.from(p.side === "LONG" ? r.long : r.short);
        const notional = Dec.from(p.size).mul(Dec.fromNumberUnsafe(m.price));
        const daily = notional.mul(hourly).mul("24");
        const ofMargin = margin.isPositive() ? daily.div(margin).toNumber() : Infinity;
        const sev = ofMargin >= th.borrowDailyOfMarginCritical ? "critical" : ofMargin >= th.borrowDailyOfMarginWarn ? "warning" : null;
        if (sev) out.push({ key: `BORROW_COST:${p.id}`, kind: "BORROW_COST", severity: sev, assetId: p.assetId, symbol: p.symbol, positionId: p.id, scope: "held", classification: "PAPER",
          title: `${p.symbol} perp borrow fees ≈ ${pct(ofMargin)} of margin per day`,
          detail: `Jupiter Perps ${p.side.toLowerCase()} borrow rate ${hourly.mul("100").toString(5)}%/h on ${notional.toString(2)} notional ≈ ${daily.toString(2)} USD per 24 h. Accrued so far ${Dec.from(p.borrowFeesAccrued ?? "0").toString(2)}.`,
          evidence: { hourlyRate: hourly.toString(), notionalUsd: notional.toString(2), projected24hUsd: daily.toString(2), ofMargin, rateObservedAt: r.observedAt }, observedAt: now, link });
        const base = input.perpRateBaseline[p.id];
        if (base) {
          const b = Dec.from(base);
          const absAnnual = hourly.sub(b).abs().mul("8760").toNumber();
          const rel = b.isPositive() ? hourly.sub(b).div(b).toNumber() : null;
          if (rel != null && Math.abs(rel) >= th.rateChangeRelWarn && absAnnual >= th.rateChangeAbsMin) out.push({ key: `FINANCING_CHANGE:${p.id}`, kind: "FINANCING_CHANGE", severity: rel > 0 ? "warning" : "info", assetId: p.assetId, symbol: p.symbol, positionId: p.id, scope: "held", classification: "PAPER",
            title: `${p.symbol} perp borrow rate ${rel > 0 ? "up" : "down"} ${pct(Math.abs(rel), 0)} since the position was first monitored`,
            detail: `${b.mul("100").toString(5)}%/h → ${hourly.mul("100").toString(5)}%/h (${(b.mul("8760").toNumber() * 100).toFixed(2)}% → ${(hourly.mul("8760").toNumber() * 100).toFixed(2)}% a year, simple).`,
            evidence: { baselineHourly: base, currentHourly: hourly.toString(), relativeChange: rel }, observedAt: now, link: "/funding" });
        }
      }
    }
  }

  for (const l of demo?.loans ?? []) {
    if (l.status !== "OPEN") continue;
    const link = `/earn?collateral=${l.collateralSymbol}`;
    const m = needMark(l.collateralAssetId, l.collateralSymbol);
    if (m) {
      const px = Dec.fromNumberUnsafe(m.price);
      const hf = loanHealthFactor(l, px);
      const ltv = loanLtv(l, px);
      const liq = loanLiquidationPrice(l);
      if (hf) {
        const h = hf.toNumber();
        const sev = h <= th.healthCritical ? "critical" : h <= th.healthWarn ? "warning" : null;
        if (sev) out.push({ key: `LIQUIDATION_RISK:${l.id}`, kind: "LIQUIDATION_RISK", severity: sev, assetId: l.collateralAssetId, symbol: l.collateralSymbol, positionId: l.id, scope: "held", classification: "PAPER",
          title: `Demo loan ${l.id} health ${hf.toString(2)}`,
          detail: `LTV ${ltv ? pct(ltv.toNumber()) : "—"} vs liquidation threshold ${pct(Number(l.market.liquidationThreshold))}; liquidation at ${l.collateralSymbol} ≈ ${liq ? liq.toString(4) : "—"} (mark ${m.price}).`,
          evidence: { healthFactor: hf.toString(4), ltv: ltv?.toString(6) ?? null, liquidationThreshold: l.market.liquidationThreshold, liquidationPrice: liq?.toString(6) ?? null, mark: m.price }, observedAt: now, link });
      }
      const qty = Dec.from(l.collateralQty);
      if (qty.isPositive() && Dec.from(l.collateralCostBasis).isPositive()) {
        const basisPx = Dec.from(l.collateralCostBasis).div(qty).toNumber();
        const drop = (basisPx - m.price) / basisPx;
        const sev = drop >= th.collateralDropWarn ? "warning" : drop >= th.collateralDropInfo ? "info" : null;
        if (sev) out.push({ key: `COLLATERAL_DETERIORATION:${l.id}`, kind: "COLLATERAL_DETERIORATION", severity: sev, assetId: l.collateralAssetId, symbol: l.collateralSymbol, positionId: l.id, scope: "held", classification: "PAPER",
          title: `${l.collateralSymbol} collateral down ${pct(drop, 1)} from cost`,
          detail: `Average cost ${basisPx.toFixed(4)} → mark ${m.price}. ${ltv && ltv.gt(l.market.maxLtv) ? `LTV ${pct(ltv.toNumber())} is above the max LTV ${pct(Number(l.market.maxLtv))}: no further borrowing.` : ""}`.trim(),
          evidence: { averageCost: basisPx, mark: m.price, drop, ltv: ltv?.toString(6) ?? null, maxLtv: l.market.maxLtv }, observedAt: now, link });
      }
    }
    const snapApr = Number(l.market.borrowApr);
    const live = input.loanLiveApr[l.id];
    if (live && snapApr > 0) {
      const rel = (live.apr - snapApr) / snapApr;
      if (Math.abs(rel) >= th.rateChangeRelWarn && Math.abs(live.apr - snapApr) >= th.rateChangeAbsMin) out.push({ key: `FINANCING_CHANGE:${l.id}`, kind: "FINANCING_CHANGE", severity: rel > 0 ? "warning" : "info", assetId: l.collateralAssetId, symbol: l.collateralSymbol, positionId: l.id, scope: "held", classification: "LIVE_DATA",
        title: `Borrow APR for loan ${l.id}'s market ${rel > 0 ? "rose" : "fell"} to ${pct(live.apr)}`,
        detail: `Snapshot at open ${pct(snapApr)} (${l.market.source}); live ${pct(live.apr)}. The demo loan keeps its snapshot rate; a real loan would pay the live rate.`,
        evidence: { snapshotApr: snapApr, liveApr: live.apr, relativeChange: rel, liveObservedAt: live.observedAt }, observedAt: now, link });
    }
    const sup = l.market.supplyApr == null ? 0 : Number(l.market.supplyApr);
    if (m && snapApr > 0) {
      const debt = Dec.from(l.debtUsd).toNumber();
      const colUsd = Dec.from(l.collateralQty).toNumber() * m.price;
      const netDaily = (debt * snapApr - colUsd * sup) / 365;
      if (netDaily > 0 && colUsd > 0 && (netDaily * 30) / colUsd >= th.borrowDailyOfMarginWarn) out.push({ key: `BORROW_COST:${l.id}`, kind: "BORROW_COST", severity: "info", assetId: l.collateralAssetId, symbol: l.collateralSymbol, positionId: l.id, scope: "held", classification: "PAPER",
        title: `Loan ${l.id} costs ≈ $${(netDaily * 30).toFixed(2)} per 30 days net of collateral yield`,
        detail: `Debt ${debt.toFixed(2)} × ${pct(snapApr)} APR − collateral ${colUsd.toFixed(2)} × ${pct(sup)} yield, simple, 365-day year.`,
        evidence: { debtUsd: debt, borrowApr: snapApr, collateralUsd: colUsd, supplyApr: sup, net30dUsd: netDaily * 30 }, observedAt: now, link });
    }
  }

  for (const r of input.rwa) {
    const scope = scopeOf(r.assetId, input.scope);
    if (!scope) continue;
    const link = `/rwa?asset=${r.assetId}`;
    const base = { assetId: r.assetId, symbol: r.symbol, scope, classification: "LIVE_DATA" as const, observedAt: now, link };
    if (r.paused === true) out.push({ ...base, key: `RWA_CONTROL:paused:${r.assetId}`, kind: "RWA_CONTROL", severity: "critical", title: `${r.symbol} mint is PAUSED`, detail: "The Token-2022 Pausable extension is set: transfers are halted by the issuer.", evidence: { paused: true } });
    if (scope === "held" && (r.permanentDelegate || r.freezeAuthority)) out.push({ ...base, key: `RWA_CONTROL:authority:${r.assetId}`, kind: "RWA_CONTROL", severity: "info",
      title: `${r.symbol}: issuer can ${[r.permanentDelegate && "move or burn", r.freezeAuthority && "freeze"].filter(Boolean).join(" and ")} holder tokens`,
      detail: "Read from the mint's on-chain extensions. This is normal for regulated tokenized securities but is a holder risk.", evidence: { permanentDelegate: r.permanentDelegate, freezeAuthority: r.freezeAuthority } });
    if (r.pendingMultiplier && r.pendingMultiplier.effectiveAt > now && r.pendingMultiplier.effectiveAt - now <= th.corporateActionWindowMs) out.push({ ...base, key: `RWA_CORPORATE_ACTION:${r.assetId}`, kind: "RWA_CORPORATE_ACTION", severity: "warning",
      title: `${r.symbol}: shares-per-token multiplier changes ${new Date(r.pendingMultiplier.effectiveAt).toISOString().slice(0, 16).replace("T", " ")} UTC`,
      detail: `ScaledUiAmount multiplier ${r.multiplier ?? "—"} → ${r.pendingMultiplier.value}. Displayed balances and per-token prices change at that time.`, evidence: { multiplier: r.multiplier, next: r.pendingMultiplier.value, effectiveAt: r.pendingMultiplier.effectiveAt } });
    if (scope === "held" && r.referenceStatus === "BLOCKED") out.push({ ...base, key: `RWA_REFERENCE:${r.assetId}`, kind: "RWA_REFERENCE", severity: "info", title: `${r.symbol}: no fresh underlying reference, premium/discount unknown`, detail: r.referenceReason ?? "Reference price unavailable.", evidence: { status: r.referenceStatus } });
    if (r.isEquity && scope !== "investigated" && !usEquitySessionOpen(now)) out.push({ ...base, key: `RWA_MARKET_HOURS:${r.assetId}`, kind: "RWA_MARKET_HOURS", severity: "info", title: `${r.symbol}: underlying US market is closed`, detail: "On-chain trading continues while the underlying is closed. Prices can gap at the next open. Exchange holidays are not modeled.", evidence: { sessionOpen: false } });
  }
  if (input.levels?.length) out.push(...levelTriggers(input.levels, input.marks, now, th, (id) => scopeOf(id, input.scope)));
  return out.sort((a, b) => (b.severity === a.severity ? a.key.localeCompare(b.key) : ({ critical: 2, warning: 1, info: 0 }[b.severity] - { critical: 2, warning: 1, info: 0 }[a.severity])));
}
