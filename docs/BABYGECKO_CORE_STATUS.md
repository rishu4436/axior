# BabyGecko Core & Universal Trading Terminal — implementation status

Spec: `docs/BABYGECKO_CORE_SPEC.md` (rev 2026-12-08). **Only spec lines 1–200 (§0 – start of §5.1 contracts) were available to the build agent; the remaining ~340 lines and the `visuals/` images were not.** Items defined only in the missing part are listed under "Not assessable".

Rollback point: production `4dc62e6` / `dpl_2eKdgWaqnCBH23aoXaXMDT8uqJky` (verified via `/api/v1/version`, 2026-12-08).
Baseline at 4dc62e6: `pnpm typecheck` pass, `pnpm test` 388/388 pass.

Status legend: DONE · PARTIAL (what is missing is stated) · NOT STARTED · N/A.

## P0

| § | Item | Status | Evidence / gap |
|---|---|---|---|
| 1 | Inspect repo, record SHA, baseline tests, screenshots | DONE | SHA/deploy above; baseline 388 tests; before screenshots 1440×900 + 390×844. 1280×800 and light-theme baselines not captured; fork tests not run (no funded or fork transactions in this build). |
| 2.1 | Single nav rail, no standalone Intelligence item | DONE | Unchanged from v1 (browser test `nav: Intelligence is no longer a primary destination`). |
| 2.1 | Terminal header: pair button, favorite, price/change/source time | DONE | `PairPicker` trigger + star in `MarketStrip`. |
| 2.1 | Remove always-visible token list | DONE | Watchlist sidebar removed; favorites live in the picker. |
| 2.1 | 48–56 px launcher lower-right, optional 220–280 px bubble, avoids order buttons | DONE | Launcher 52 px desktop / 48 px mobile; order panel reserves a 76 px band; test asserts launcher is below the Buy button. |
| 2.1 | Bubble: one page-aware observation, expand, dismiss, accessible | DONE | `babygecko-bubble` (role=status, polite), dismiss, 2-line clamp. |
| 2.2 | Searchable combobox / mobile full sheet | DONE | Desktop fixed popover, mobile full-screen sheet (tests). |
| 2.2 | Search by name, ticker, mint, CoinGecko ID | DONE | Local registry + debounced (350 ms), abortable CoinGecko `/search`. |
| 2.2 | Search by pool | DONE | Picker “Pools” filter → /api/v1/search/pools (CoinGecko onchain, paid key; keyless says so). Shows DEX, liquidity, 24h volume, heuristic flags, copyable pool address. Opens the terminal only when the base token is a verified AXIOR market (AXIOR still routes via Jupiter, not the chosen pool); otherwise research-only link to GeckoTerminal. |
| 2.2 | Switch base/quote independently | PARTIAL | Quote side shows USDC only (the only quote AXIOR routes); no fabricated pairs. |
| 2.2 | Favorites first, empty state, star without closing | PARTIAL | Done; persisted per browser (existing watchlist), not per wallet. |
| 2.2 | Results: icon fallback, chain, truncated mint + copy, verified badge, capability label | DONE | Labels: Tradable / RWA · tradable / Research only. |
| 2.2 | Canonical-ID keys, symbol collisions → explicit choice | DONE | Keys `solana:<mint>` / `cg:<id>`; nothing auto-selects. |
| 2.2 | Keyboard, ARIA combobox, focus return | DONE | ↑↓/Enter/Esc, `aria-activedescendant`, focus returns to trigger (test). |
| 2.2 | Loading/empty/rate-limited/error/offline states | DONE | Status line in picker. "Unsupported" folded into Research only. |
| 2.2 | Atomic switch; no amounts/slippage/quotes carried over | DONE | Route change + `TradeTerminal` keyed by asset; BabyGecko overlays are per-market. |
| 2.3 | 380–440 px resizable dock (min 320), reflow, drawer on narrower desktop | DONE | Default 400, 320–480 via drag or arrow keys; docked ≥1280 px, drawer below. |
| 2.3 | Header: logo, context chip `SOL / USDC · 30m`, status, minimize, close, settings | DONE | |
| 2.3 | Views Brief, Chat, Levels, News, On-chain, Risk, Events | DONE | |
| 2.3 | Multiline input, mic, send, suggested chips | DONE | Mic = browser Web Speech API when present (disabled with reason otherwise); transcript shown before sending. |
| 2.3 | Concise answers, expandable evidence, safe rendering, scroll anchoring | DONE | Plain text only (no HTML/markdown injection). |
| 2.3 | UI states (idle, fetching, ready, degraded, rate-limited, unavailable, dismissed), reduced motion | DONE | Header: Idle / Loading <bundle> / Ready / Ready · partial data / Ready · some data stale / Rate-limited / Data unavailable; STALE also per finding. |
| 2.3 | Default collapsed; no auto-popup on route change; dedupe + 10-min cooldown | DONE | `pickInsight` unit tests. |
| 2.3 | Typed chat buttons, undo only BabyGecko overlays | PARTIAL | Draw zones, Hide zones, Open asset, Open tab/section, evidence expander. "Compare pools", "Open execution report" not built. |
| 2.4 | Trade / asset research context | DONE | |
| 2.4 | Markets context | PARTIAL | Bubble = largest 24h mover (≥$10M vol) from CoinGecko; Megafilter explanation not in bubble. |
| 2.4 | Portfolio context | PARTIAL | Demo 24h holdings change (estimated, shown only when all marks exist); live wallet 24h not built. |
| 2.4 | RWA context | PARTIAL | US session open/closed bubble; premium per asset in chat. |
| 2.4 | Wallet investigation | PARTIAL | Chat: public-address balances (verified vs unverified), no identity inference, no history/P&L. |
| 2.4 | Funding context | DONE | Bubble: SOL perp funding direction across venues with ≥ $1M volume (CoinGecko /derivatives, per-period, not annualized). |
| 2.4 | Earn & Borrow context | DONE | Bubble: highest USDC supply rate across Jupiter Lend/Kamino markets, APY normalized to APR exactly as the Earn page does; venue API source + IST time. |
| 2.4 | Strategies / Tx preview context | NOT STARTED | Logo-only bubble (honest idle); chat suggestions per page. |
| 2.4 | Landing/Home "Did you know?" | N/A | `/` redirects to `/trade/sol`; reviewed glossary exists in code but there is no landing page. |
| 2.4 | News list / article states | N/A | AXIOR has no news pages; news is inside BabyGecko and asset research. |
| 2.4 | Context switches immediately, wallet dialogs take precedence, mute, private context per account | DONE | Wallet menu / connecting / tx-pending hide the assistant; account change drops private chat. |
| 2.5 | Mobile launcher above nav + safe-area, bottom sheet w/ drag handle, picker sheet | DONE | 390×844 tests; 360×800 not separately tested. |
| 2.5 | Accessibility, light theme | PARTIAL | Semantic roles, focus, polite live regions, reduced motion; light theme not visually verified this release. |
| 3 | Competitive patterns adapted, nothing cloned | DONE | Original gecko mark retained. |
| 4 | `packages/babygecko` pure TS + workspace context store | DONE | `@axior/babygecko`, `apps/web/src/store/workspace.ts`. |
| 4 | No path to mutations: import-graph + runtime validation | DONE | `tests/security/intelligence-readonly.test.ts` (now incl. BabyGecko dirs), `tests/security/babygecko-readonly.test.ts`, `actions.test.ts`; browser test records zero non-GET/mutation requests during chat. |
| 4 | contextVersion / stale guards / AbortController | DONE | Version guard on every action and auto-apply; picker requests abort; chat requests abort on navigation (no answer is posted to the new view; cached tab bundles are shared and simply discarded). |
| 5.1 | Deterministic intent engine (normalization, clauses, negation, quotes, typo, assets, timeframes, filters, statuses) | DONE | 69 unit tests in `packages/babygecko/src/intent.test.ts`. |

## Not assessable (defined in the missing spec part)

Priorities and acceptance criteria for these §0 scope items are in spec lines 201+, which were not available: personal feed, portfolio performance & stress testing, historical replay, derivatives expansion, protection insights in BabyGecko, trade journal / execution analysis, LP planner, expanded RWA premium research, and any §5.2+ details. Current state: stress testing, Fibonacci, replay, LP, execution and strategy reports are **NOT STARTED** and answer "not available in BabyGecko Core yet". Existing Funding, Protection Center, RWA intelligence and Strategy Lab are unchanged.

## Progress log (IST)

- 2026-12-09 00:10 IST — **P0 in production.** PR #37 → next, release PR #38 → main (f9169eb). CI green (verify, secrets, e2e-preview: 63 passed, 3 flaky-on-retry). Candidate dpl_3uvW1B4BJs7eRpzKcr7DrhG8WjYN verified at 1440/390, then `vercel promote`d; https://axior-app.vercel.app/api/v1/version reports f9169eb. Smoke: Jupiter spot quote USDC→SOL ok, Lend markets 362 borrow / 79 earn with all three sources ok; BabyGecko chat/zones, picker, SOL views pass against production. Rollback: 4dc62e6 / dpl_2eKdgWaqnCBH23aoXaXMDT8uqJky.
- P1 in PR #39: Funding and Earn & Borrow bubbles, chat AbortController on navigation, degraded header states.
- 2026-12-09 00:50 IST — **P1 batch 1 in production.** PR #39 → next, release PR #40 → main (2fda513). CI green (e2e-preview 65 passed, 3 flaky-on-retry). Candidate dpl_5cj5tsNdZW6YgRZ6CqYwtL2KoSQY verified at 1440/390 (funding/earn bubbles, chat zones, SOL views pass), promoted; production /api/v1/version = 2fda513. Smoke: Jupiter quote ok, Lend 362/79 all sources ok. Rollback: f9169eb / dpl_3uvW1B4BJs7eRpzKcr7DrhG8WjYN.
- P1 batch 2 in PR #41: pool search in the pair picker.
- 2026-12-09 01:35 IST — **Pool search in production.** PR #41 → next, release PR #42 → main (a3c1a98). CI green (e2e-preview 68 passed, 1 flaky-on-retry). Candidate dpl_CyKjQAr2wZn7vTDSyiR1aoBLcdmy verified at 1440/390 (picker incl. Pools, chat zones), promoted; production /api/v1/version = a3c1a98. Smoke: Jupiter quote ok, Lend 362/79 all sources ok, /api/v1/search/pools 12 results (pro plan). Rollback: 2fda513 / dpl_5cj5tsNdZW6YgRZ6CqYwtL2KoSQY.
- Spec lines 201–539 exist in the owner's attachment but are not yet in this repo (the build agent could not read the private file). Until they are added, the "Not assessable" section above stands; P0/P1/P2 items from that part are not yet tracked here.
