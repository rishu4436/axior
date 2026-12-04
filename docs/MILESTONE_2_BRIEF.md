AXIOR — Milestone 2: Financial Infrastructure and Trading Innovation
(User's brief, verbatim content, received Dec 4 2026 15:26 IST)

Do not record the final hackathon demo yet. Continue development.
Repository: https://github.com/rishu4436/axior
Production: https://axior-app.vercel.app/
Preserve the current working application, existing design system, CoinGecko integration, RWA workspace and all verified functionality.

1. Establish the baseline
- Inspect the latest main branch. Record the current commit SHA.
- Preserve the current working production deployment as a rollback point.
- Run the existing 107 automated tests and 25 browser tests.
- Correct outdated deployment information in the capability matrix.
- Reconcile the 17 versus 19 asset discrepancy.
- Add a public build-version indicator so we can verify which repository commit is deployed.

2. Implement genuine spot execution infrastructure
Complete wallet connectivity verification using an actual Wallet Standard-compatible browser wallet.
Implement the production-capable transaction lifecycle: Quote, Prepare, Inspect, Simulate, User authorization, Sign, Submit, Confirm, Reconcile, Generate execution receipt.
Expand transaction inspection beyond program allowlists. Validate instruction semantics, address lookup tables, signer permissions, token accounts, transfer amounts, destinations, fee recipients and unexpected authority changes.
Keep public mainnet signing and broadcasting disabled until explicitly approved and security checks pass.
Implement Surfpool fork testing using dedicated locally funded test wallets. Capture real local program execution evidence. Do not spend real funds.

3. Implement Earn & Borrow
Investigate the current supported Jupiter Lend and Kamino integrations.
Build a functional lending workspace with: live market discovery; supply and borrowing rates; available liquidity; collateral eligibility; loan-to-value ratios; liquidation thresholds; borrowing capacity; position health; supply, withdraw, borrow and repay transaction preparation.
Support compatible fork-tested execution workflows.
Investigate Project 0 as a secondary integration for cross-venue capital management.
Do not fabricate available lending markets or yield rates.

4. Expand the RWA pillar
RWA remains a core component of AXIOR.
Implement issuer intelligence, verified tokenized asset metadata and RWA collateral discovery.
Identify which existing Solana tokenized equities can genuinely be supplied as collateral.
Allow users to inspect borrowing capacity against eligible assets.
Investigate permitted underlying equity reference-price sources.
Implement premium and discount comparisons only when valid reference prices are available. If no suitable reference-price provider is available, retain the existing blocked status rather than inventing data.

5. Implement True Cost Engine V2
Extend the existing spotTrueCost and financing functions into an integrated financial intelligence engine.
Calculate: entry and exit costs; network fees; price impact; funding or borrowing charges; collateral yield; financing costs; alternative instrument economics.
Embed the results contextually into the trading terminal and portfolio.
Users must still trade through ordinary market, limit, buy, sell, long and short controls. Do not introduce a mandatory exposure-definition workflow.
Use actual CoinGecko and native protocol data. Do not assume that funding intervals or rates are known when they are unavailable.
Provide optional financing projections over 1, 7, 30 and 90 days. Clearly distinguish estimates from actual costs.

6. Implement perpetual trading integration
Research the current Jupiter Perps program and its keeper-based settlement mechanism. Investigate other operational Solana perpetual venues if necessary.
Implement at least one genuine perpetual trading adapter with: market discovery; position preparation; collateral; native leverage limits; opening and closing requests; position reductions; liquidation information; financing charges; keeper fulfillment monitoring; settlement reconciliation.
Where external keeper functionality cannot be reproduced locally, document that limitation.
Do not claim a position-request transaction is a completed trade.

7. Implement position refinancing
Connect the existing refinancingBenefit calculation to actual market and position data.
Compare existing perpetual financing with compatible alternative venues or leveraged lending instruments.
Account for: closing costs; opening costs; funding and borrowing rates; collateral yield; required capital; slippage; liquidation risks; temporary exposure; uncertainty.
Provide actionable contextual opportunities within open positions. Do not automatically migrate positions.

8. Expand demo trading
Implement realistic demo funding accrual using explicitly documented simulation assumptions or verified venue-specific intervals.
Expand supported perpetual and RWA instruments where data permits.
Add simulated lending, borrowing and leveraged spot.
Maintain exact virtual ledger accounting. Preserve complete isolation from real execution.

9. Implement Strategy Lab
Create a functional strategy builder and historical backtesting system powered by CoinGecko data.
Support technical indicators, trend following, mean reversion, periodic accumulation, funding strategies where data exists, and portfolio rebalancing.
Calculate realistic performance after fees and slippage. Prevent look-ahead bias.
Include historical replay, strategy reports and demo-account execution.

10. Implement protection and intelligence
Create position monitoring for liquidation risk, borrowing costs, financing changes, collateral deterioration and RWA-specific risks.
Implement in-app alerts and extensible notification infrastructure.
Personalize insights to assets that users hold, watch or explicitly investigate.
Keep AI optional and financial calculations deterministic. Do not enable unrestricted autonomous trading.

11. Deployment workflow
Investigate connecting GitHub to the existing Vercel project. (NOTE: already done Dec 4 15:20; pushes to main auto-deploy to production, alias axior-app.vercel.app is a project domain.)
Do not create another unnecessary production project.
Use preview deployments for development and gated production releases. Require passing tests before production promotion.
If automated Git integration requires owner approval, report the exact configuration needed.
Protect all existing environment variables. Do not expose the CoinGecko API key.

12. Design requirements
Preserve the AXIOR brand identity and professional trading-first design.
Continue improving interaction quality, information density, responsiveness and visual hierarchy.
Never introduce duplicate primary navigation. Do not use promotional banners inside trading workspaces.
Avoid fake order books, decorative gradients, unnecessary panels and generic admin-dashboard layouts.
Every new feature must feel like part of the same application.

13. Verification requirements
For every completed module: run financial unit tests, security tests, protocol integration tests, compatible Surfpool fork tests, browser tests; verify responsive layouts; record actual results; update the capability matrix; update documentation; commit working implementation.
Do not mark features verified solely because their UI renders.
Maintain separate classifications for live data, paper execution, fork execution and actual mainnet settlement.

14. Final milestone report
Provide: Git commit SHA; implemented features; verified integrations; financial calculation evidence; test results; screenshots; fork transaction receipts; production deployment status; security findings; remaining blockers.

Do not stop at a roadmap. Continue implementing the complete AXIOR vision.
Do not record the final hackathon video until the next milestone has been reviewed.
Do not spend real funds or enable unrestricted mainnet execution without explicit authorization.
