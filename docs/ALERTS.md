# Protection and alerts

AXIOR monitors positions and in-scope assets with **deterministic rules** (`packages/alerts`). Each alert carries the inputs and computed values that produced it. No AI is involved. Alerts only **link to a page for review**: the monitoring code can't place, change or cancel anything (a security test enforces this), and autonomous execution stays disabled by policy.

## What is monitored

| Monitor | Applies to | Rule (defaults, editable in Intelligence → Protection) | Classification |
|---|---|---|---|
| Liquidation distance | Demo perps | `(mark − liq) / mark` for longs (mirrored for shorts) ≤ 15% → warning, ≤ 5% → critical. `liq` comes from the demo engine, net of accrued financing | PAPER |
| Loan health | Demo loans | Health = collateral × price × LT / debt; ≤ 1.25 → warning, ≤ 1.10 → critical | PAPER |
| Borrow cost | Demo perps | Live Jupiter Perps hourly rate × notional × 24 h, as a share of margin: ≥ 1%/day → warning, ≥ 3%/day → critical | PAPER (live rate) |
| Borrow cost | Demo loans | Net 30-day carry = (debt × APR − collateral × supply APR) × 30 / 365, when it's ≥ 1% of collateral → info | PAPER |
| Financing change | Demo perps | Live rate vs the first rate observed for the position: \|Δ\| ≥ 25% relative **and** ≥ 1 pp annualized | PAPER |
| Financing change | Demo loans | Live Jupiter Lend vault APR vs the APR snapshot taken at open, with the same thresholds | LIVE_DATA |
| Collateral deterioration | Demo loans | Mark vs average cost: −10% → info, −20% → warning; notes when LTV is above max LTV | PAPER |
| RWA paused | Held, watched or investigated xStocks | Token-2022 Pausable is set → critical | LIVE_DATA |
| RWA issuer controls | Held xStocks | Permanent delegate or freeze authority present → info | LIVE_DATA |
| RWA corporate action | Held or watched | ScaledUiAmount multiplier change scheduled within 7 days → warning | LIVE_DATA |
| RWA reference | Held | Premium/discount blocked (stale reference) → info, with the reason | LIVE_DATA |
| RWA market hours | Held or watched equities | US regular session closed (Mon–Fri 09:30–16:00 New York, DST-aware; exchange holidays **not** modeled) → info | LIVE_DATA |
| Stale data | Any monitored position | Mark older than 10 min, or missing: risk checks for that asset **pause** and a warning says so. AXIOR never guesses a price | LIVE_DATA |

## Personalization

Scope (`useMonitorScope`):
- **held:** demo spot holdings, perps and loan collateral, plus the connected wallet's verified balances;
- **watched:** the watchlist;
- **investigated:** the 12 assets opened most recently in the trade terminal or RWA intelligence.

Assets outside the scope produce no alerts. Each alert names the scope it came from.

## Notification infrastructure

- `evaluate(input, thresholds)` is pure and returns the current alert set.
- `diffAlerts(prev, next)` produces `raised`, `escalated` and `resolved` events. A condition notifies once, and again only when its severity escalates.
- `dispatch(events, active, channels, muted)` delivers to every `NotificationChannel { id, label, minSeverity, deliver }`. Muted keys and resolutions are skipped, and a failing channel is reported without breaking the others.
- Shipped channels:
  - **in-app:** the bell badge and menu, plus the Protection center with its history;
  - **browser Notification:** opt-in, warnings and above.
- Email, webhook and push channels implement the same interface. None is enabled because they need an owner-approved destination.
- The engine runs in the app shell every 30 s and whenever data changes. State persists locally (`axior:alerts:v1`).

## Verification

- `packages/alerts/src/alerts.test.ts` (8 tests): every tier boundary with hand-computed values, the stale-data pause, scope filtering, DST-aware session checks, raise/escalate/resolve and mute behavior, failing channels, and determinism.
- Security test: the alert code imports no order or position mutators and makes no network or signing calls.
- Browser test `protection: …`: a 20× demo perp raises a critical liquidation alert in the bell and in the Protection center, and held scope shows SOL (`docs/screenshots/desktop-1440-protection.png`).
