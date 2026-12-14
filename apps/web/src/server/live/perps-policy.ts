/** Pure guardrail decision for Jupiter Perps requests (unit-tested). */
import type { LiveConfig } from "@axior/config";

export const PERPS_MIN_COLLATERAL_USD = 10;
/** AXIOR beta limit (Jupiter allows more). */
export const PERPS_MAX_LEVERAGE = 20;
export const PERPS_DEFAULT_LEVERAGE = "2";
export const PERPS_PAUSED = "New perpetual positions and increases are disabled on this server. You can still review and close an existing position.";

export function perpReadiness(cfg: LiveConfig) {
  const open = cfg.enabled && cfg.perpsEnabled;
  return {
    open, close: cfg.enabled,
    reason: !cfg.enabled ? "Mainnet submission is disabled on this server. Quotes and simulations are available." : open ? "Wallet-signed opens and closes are enabled." : PERPS_PAUSED,
    maxCollateralUsd: cfg.maxTxUsd,
    minCollateralUsd: PERPS_MIN_COLLATERAL_USD,
    maxLeverage: PERPS_MAX_LEVERAGE,
  };
}

export function decidePerpLive(cfg: LiveConfig, x: { action: "increase-position" | "decrease-position"; inspectionOk: boolean; simulationOk: boolean; keeperPresigned: boolean; slippageBps: number; collateralUsd: number | null; leverage: number | null; inputToken?: string }): { eligible: boolean; reasons: string[] } {
  const r: string[] = [];
  if (!cfg.enabled) r.push(cfg.reason);
  else if (x.action === "increase-position" && !cfg.perpsEnabled) r.push(PERPS_PAUSED);
  if (!Number.isSafeInteger(x.slippageBps) || x.slippageBps < 0 || x.slippageBps > cfg.maxSlippageBps) {
    r.push(`Slippage must be between 0 and ${cfg.maxSlippageBps} bps`);
  }
  if (!x.inspectionOk) r.push("Transaction inspection did not pass");
  if (!x.simulationOk) r.push("Mainnet simulation did not succeed");
  if (!x.keeperPresigned) r.push("Jupiter's keeper did not pre-sign this request");
  if (x.action === "increase-position") {
    if (x.inputToken !== "USDC") r.push("Live perps collateral is USDC only");
    if (x.collateralUsd === null || !Number.isFinite(x.collateralUsd)) r.push("Collateral USD value unknown (fails closed)");
    else {
      if (x.collateralUsd < PERPS_MIN_COLLATERAL_USD) r.push(`Collateral $${x.collateralUsd.toFixed(2)} is below the $${PERPS_MIN_COLLATERAL_USD} minimum`);
      if (x.collateralUsd > Number(cfg.maxTxUsd)) r.push(`Collateral $${x.collateralUsd.toFixed(2)} exceeds the per-transaction limit of $${cfg.maxTxUsd}`);
    }
    if (x.leverage === null || !Number.isFinite(x.leverage) || x.leverage < 1.1) r.push("Leverage must be at least 1.1×");
    else if (x.leverage > PERPS_MAX_LEVERAGE) r.push(`Leverage ${x.leverage}× exceeds AXIOR's beta limit of ${PERPS_MAX_LEVERAGE}×`);
  }
  return { eligible: r.length === 0, reasons: r };
}
