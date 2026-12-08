<!--
Preserved copy of the owner-provided master spec "AXIOR — BabyGecko Core & Universal Trading Terminal" (rev 2026-12-08).
NOTE (implementation agent, 2026-12-08): only lines 1–200 of the original ~540-line markdown were available to the build agent;
the remainder (after the start of the §5 ParsedIntent contract) was not accessible and is NOT reproduced here.
The images referenced under visuals/ were not provided; the textual layout fallback in §2.6 was used instead.
-->

# AXIOR — BabyGecko Core & Universal Trading Terminal

**Master implementation prompt for the professional coding agent**  
Revision: 2026-12-08 | Product: AXIOR | Track: CoinGecko × Superteam Long Tail — Trading & Financial Markets  
Repository: https://github.com/rishu4436/axior  
Existing production: https://axior-app.vercel.app/  
Tagline: One Terminal. Every Market.  
Assistant: BabyGecko — Your financial companion, always in context.

> **Instruction to the coding agent:** Implement the complete scope below in the existing repository. This is a build specification, not a request to produce another proposal. Reuse the financial engines, CoinGecko wrappers, existing UI, wallet integrations and safety infrastructure. Work in reviewable phases; do not stop between normal engineering steps waiting for approval. Stop only at actual authorization, payment, external credential, production configuration, or transaction boundaries. Report blocked items with exact evidence; continue all independent work. Do not fake completion.

## 0. Scope lock and priorities

**Included now:** global BabyGecko assistant, contextual compact insights, deterministic text commands and voice input, agentic chart controls, dynamic asset search, favorites dropdown, broad research coverage, expanded on-chain/market intelligence, market scanner, wallet investigation, token health, personal feed, portfolio performance and stress testing, historical replay, derivatives, protection insights, trade journal/execution analysis, LP planner and RWA premium research. Preserve existing spot, lending, strategies and demo/live workflows. Implement the financial modules in the order below and integrate them into existing workspaces, not as many new dashboards.

**Explicitly excluded this release:** BabyGecko Agents/Agent Studio, user-defined persistent monitoring agents, Telegram/Discord bot or account linking, Helius webhook infrastructure for agent subscriptions, hourly/2h/3h external reports, background agent scheduling, automated copy trading, automated financial execution, new paid services, mandatory LLM keys, premium payment wall. Existing in-app position protection can remain; do not build new 24/7 agent infrastructure. Future agent work is a separate milestone, not a hidden dependency for this build.

**Core is free and functional without any LLM.** Existing server-side CoinGecko credentials are needed for plan-gated market data, but the *user* never supplies those or an LLM key. Do not confuse “no LLM key” with “no provider key on server.” A future managed LLM subscription can be layered on top of typed intents and evidence; do not implement billing, upsells or mandatory BYOK now. Keep older optional AI code isolated/off by default; never use it to satisfy Core acceptance tests. Do not advertise deterministic summaries as unrestricted generative reasoning.

**Financial boundary:** BabyGecko is read-only with respect to financial state. It can change UI, draw overlays, open research, prepare an advisory scenario or navigate to the existing trading form. It cannot sign, submit, fund, withdraw, borrow, repay, set real orders, change leverage, enable execution flags, or call transaction mutation endpoints. Existing trading functionality remains separate and under its existing security policy. Do not spend any of the previously allocated $50 QA capital during this UI/intelligence build. Any funded transaction requires explicit separate owner approval. Do not expand public trading eligibility automatically from search.

**Priority:** P0 = must work for hackathon release; P1 = complete after P0 passes, within remaining time, without destabilizing production; P2 = polish if time permits. No unimplemented P1/P2 feature should appear as working. Scope is broad; if timing is constrained, ship a stable P0 and show actual status for each remaining P1/P2, not a fabricated all-green report.

## 1. Start by inspecting the actual repository

- Fetch current `main`, latest PRs, deployed SHA (`/api/v1/version` if still supported), CI and environment capability flags. Record rollback point. Do not assume the old README reflects current code. Read `docs/CAPABILITY_MATRIX.md`, `docs/TESTING.md`, `docs/INTELLIGENCE_PLAN.md`, `docs/COINGECKO_CAPABILITY_AUDIT.md`, `docs/SECURITY.md`, `docs/SOLANA_INTEGRATION.md`, `docs/LENDING.md`, `docs/FINANCIAL_MODELS.md`, `docs/evidence/mainnet/SUMMARY.md` and current app routes.
- Repository evidence previously reported 19 verified entries / 17 base tradable assets, 36 intelligence wrappers, bounded streaming test, typed evidence envelopes, Market Radar, wallet intelligence, historical Hyperliquid funding, and mainnet spot/RWA swaps plus Jupiter Lend Earn supply/withdraw on Dec 7. This is a baseline to reconcile, NOT a guarantee about the current release. Some docs are stale; do not regress any working features. Perps, Kamino execution, wrapped SOL lending and Pyth entitlements have had unresolved limitations; inspect latest state rather than claiming fixes or expanding security gates in this release.
- Identify all current uses of static asset registry, `generateStaticParams`, quote validation, watchlists, routes, chart component, chart markers, Intelligence page, portfolio snapshots, news/insights wrappers, funding/cost/strategy engines. Preserve existing stable URLs and bookmarks, redirect legacy Intelligence routes to appropriate research views if needed. Keep deep links working.
- Run baseline typecheck, unit/security/integration, build, dependency audit, secret scan, browser suite, applicable fork tests. Record exact SHA and evidence. Establish screenshot baseline at 1440×900, 1280×800, 390×844, light/dark. Work on feature branch, verify preview, merge through current review gates. No unapproved changes to Vercel account, production promotion, credentials or financial policies.

## 2. Product experience and visual specifications

The references in `visuals/` are original annotated schematic mockups, not live screenshots or final financial charts. Values are synthetic. Use layout and interaction intent, not invented sample figures in production. Preserve existing AXIOR brand (blue #2563FF, ink #0B0F1A, mint #14D4A4), theme tokens, typography, responsive rail and existing functional order form. Do not redraw entire app or introduce duplicate top and side primary navigation. Visual examples use a provisional gecko mark; create an original minimal vector logo, avoid copying CoinGecko or Grok marks and do not imply official affiliation. Naming clearance is a commercial-launch consideration.

### 2.1 Desktop terminal, collapsed assistant (P0)

![Reference 01 — Terminal with compact BabyGecko bubble](visuals/01-terminal-collapsed.png)

- Top utilities: search, wallet, mode, settings. Existing single navigation rail. Remove standalone Intelligence primary item; do not add a second BabyGecko navigation rail. Access existing research via Markets, ticker context, Portfolio, News and deep links.
- Terminal header: active base/quote pair button, compact asset metadata, favorite toggle, price/change/source time, mode. Remove horizontal list of 10–15 always-visible tokens; no second market picker beneath chart.
- Chart dominates; right order panel remains familiar; bottom tabs for orders, positions, history and receipts. BabyGecko launcher anchored to lower right safe slot, outside action hit areas. 48–56 px clickable logo (44 px minimum accessible target). One optional 220–280 px brief bubble on its left. Reserve bottom space if needed; avoid covering order/confirmation buttons.
- Bubble shows a single material, page-aware observation (one/two lines, ellipsis), with click to expand, dismiss and accessible name. Idle logo-only mode is valid. No constant rotating spam, no generic recommendations for users holding only USDC.

### 2.2 Pair selector (P0)

![Reference 02 — Searchable pair picker](visuals/02-market-picker.png)

- Clicking `SOL / USDC` opens one searchable combobox/popover, on mobile full sheet. Search by name, ticker, mint, pool or CoinGecko ID; allow switching base/quote independently using the same selector. Default quote assets from existing supported universe, not fabricated pairs. Show favorites first when query empty; if no favorites, friendly empty state with search affordance. Recent items optional separate tab, not a fixed token strip. Optional filter All / Solana / RWA / research / tradable.
- Results: token icon with safe fallback, symbol, full name, chain, truncated mint (copy full address), relevant verified identity badge only when backed, source, capability label (research, quote available, eligible for live trading, restricted). Star/unstar without closing picker; persist favorites per wallet/session or anonymous local browser. Use canonical ID, never ticker as key. Distinguish native BTC from wrapped representations. A symbol collision opens explicit choice rather than silently selecting.
- Keyboard: up/down, Enter, Escape, focus return, accessible combobox roles. Debounce ~300–400 ms; abort stale request; paginated/virtualized results; no fetching millions of tokens. Show loading, empty, rate-limited, unsupported, error and offline states.
- On select, update URL, chart, price, research context, trade form and BabyGecko atomically. Clear previous quote/overlays or restore saved overlays scoped to exact market/timeframe. Do not retain amounts, slippage consent or old quotes when changing pair; preserve safe preferences only.

### 2.3 Expanded BabyGecko chat and chart actions (P0)

![Reference 03 — Chat-to-chart dock](visuals/03-chat-to-chart.png)

- On wide desktop expand into a ~380–440px resizable dock (min ~320 px); chart and order area reflow, no overlap. At narrower desktop use a dismissible drawer or bottom panel with trading controls still accessible; never cover wallet dialogs. Example drawing widths in reference are illustrative; adapt to viewport.
- Header: logo, BabyGecko, context chip `SOL / USDC · 1H`, status, minimize, close, settings; accessible keyboard focus. Local views: Brief, Chat, Levels, News, On-chain, Risk, relevant more tabs (not separate primary navigation). Input multiline textarea, mic, send, suggested action chips. Show concise responses with optional expandable evidence and source time; render markdown safely, no arbitrary HTML. Keep scroll anchored unless user scrolls up.
- UI states: idle, actual fetching/computing, insight-ready, degraded/stale, rate-limited, unavailable, dismissed. Small breathing/blink or ring during actual work; no artificial waiting, no fake chain-of-thought, respect `prefers-reduced-motion`. Status examples: “Loading 1H candles”, “Calculating zones”, “Data unavailable”. Click logo opens expanded; minimize retains last relevant brief; close = logo only. Default collapsed. Save per-user preference; auto-popup optional, only meaningful new finding, no modal hijack. Deduplicate by insight ID, page, asset and time bucket; cooldown e.g. 10 min per repeated low-priority insight, higher-priority material risks may surface once with dismiss. No updates on background tabs unless existing approved mechanism; never promise ongoing monitoring.
- Chat messages may contain typed buttons `Draw zones`, `Hide zones`, `Open SOL`, `Explain method`, `View source`, `Compare pools`, `Open execution report`. Buttons dispatch validated local workspace actions. Support undo/clear only BabyGecko overlays, not user's orders/position markers/manual drawings. No automatic transaction.

### 2.4 Contextual page-aware states (P0)

![Reference 04 — Context state examples](visuals/04-context-states.png)

| Workspace | Default collapsed bubble | Expanded brief / useful actions |
|---|---|---|
| Landing/Home | Verified educational fact, market pulse or new insight | “Did you know?” definition sourced or internally reviewed; general market sentiment, explore category, learn; never fabricated trivia or unsolicited buys |
| Markets | Meaningful volume/liquidity/sector change | Market Radar, Megafilter, filter results, explain coverage; open token |
| Trade | Active asset + nearest verified level, news or risk | Support/resistance, indicators, funding, technical structure, holdings, recent news, events, on-chain risk, pre-trade costs; chart actions |
| Asset research | Key fundamental/technical observation | Detailed sections reused from existing Intelligence; source, method and freshness |
| News list | Relevant headlines or grouped developments | News by selected asset / holdings; filter and summarize available excerpts |
| News article | “Short on time? Read the key points.” | Selected article summary, key facts, relevant assets, why it may matter, original source; never pretend full content when only headline/excerpt exists |
| Portfolio | Last 24h value changes if data complete | P&L, flows, top contributors, new/closed positions, financing and concentration; stress test; partial states when missing baseline |
| Wallet investigation | Observed swaps/transfers for pasted public address | Balances, activity, P&L and provenance; no identity inference; no background alerts |
| RWA | Market hours, feed availability, price divergence | Issuer, underlying, events, collateral, venue liquidity, validated premium; switch to trade |
| Funding | Material normalized funding/basis divergence | Venue comparison, OI, interval, spot reference, costs; no unsupported annualization |
| Earn/Borrow/Capital | Rate changes, health, LP scenario | Borrowing capacity, liquidity, position simulation, net costs, compare pools |
| Strategies | Benchmark comparison and drawdown | Explain assumptions, sensitivity, historical replay and limitations |
| Transaction preview/receipt | Execution quality / risk if data supports | Quote vs reference, minimum received, real fees, finalized status; no signature/submission access |

When asset or page changes, the active context switches immediately. Do not auto-open expanded panel on every route change. Never display prior asset data as current. No prompts while wallet modal open; suspend assistant and close any overlay conflict. User can mute proactive insights while retaining chat. Keep latest useful brief in context; do not reuse private wallet context across sessions/accounts or share it in public URLs.

### 2.5 Mobile and accessibility (P0)

![Reference 05 — Mobile launcher, bottom sheet and picker](visuals/05-mobile.png)

- 390×844 and 360×800 minimum checks. Logo above nav and safe-area inset. Bubble max available width, no offscreen text. Expanded bottom sheet supports drag handle, close, keyboard scroll, viewport resize with input focused; picker becomes modal sheet. Wallet dialogs have precedence. Do not shrink terminal chart to unreadable dimensions.
- WCAG-oriented contrast, semantic buttons, focus trap only in modal, escape/back dismiss, no keyboard trap, screen-reader announcements for relevant status (polite, not every tick), reduced motion, source timestamps. Color plus labels for support/resistance and warnings. Verify light theme.

### 2.6 Layout fallback if images unavailable

```text
DESKTOP (collapsed)
[AXIOR rail] [ Search             Wallet / Demo-Live / Settings ]
[one nav   ] [ SOL / USDC v  ★   price/time ] [ order entry        ]
[          ] [ chart + timeframe + overlays] [ buy/sell + quote   ]
[          ] [                             ] [ review / approval  ]
[          ] [ positions / orders / receipts                    ]
[          ]                     [ one-line insight ] [ GECKO ]

DESKTOP (expanded): rail | chart / positions | order | BabyGecko dock
BabyGecko dock: context / state | Brief Chat Levels News | messages
               evidence / action buttons | mic + multiline input + send
MOBILE: existing nav + chart + order; launcher in safe slot;
        open a dismissible bottom sheet or full-screen market picker.
```

## 3. Competitive inspiration — adapt patterns, do not clone (P0)

Use these documented products as design references. Do not copy protected branding or claim feature parity. Prior research was documentation-based; verify current UI capabilities where material before using them.

| Reference | Adapt for AXIOR |
|---|---|
| [CMC Agentic Charts](https://coinmarketcap.com/cmc-ai/agentic-charts/) | Chat-to-chart, technical level annotations, timeframe controls, explainable results |
| [TrendSpider Sidekick](https://help.trendspider.com/kb/sidekick-ai/trendspider-sidekick) | Chart annotations and market scanner commands, backtest explanation |
| Grok's floating X assistant interaction | Compact persistent launcher, glanceable bubble, manual expand; original icon |
| [ChainGPT](https://www.chaingpt.org/) | Token-specific intelligence, market context, structured technical research |
| [Nansen Solana analytics](https://release.nansen.ai/help/articles/9214978-solana-on-nansen), [Profiler](https://academy.nansen.ai/help/articles/0002013-profiler-101) | Wallet intelligence, activity and holders; no unverified address labels |
| [Axiom](https://axiom.trade/), [Birdeye](https://birdeyeterminal.com/), [GMGN](https://gmgn.ai/) | Long-tail discovery, compact selectors, filtering and watchlists |
| [Bubblemaps](https://bubblemaps.io/) | Concentration and evidence-based wallet relationships (only when data permits) |
| [TradingView](https://www.tradingview.com/) | Historical replay, technical overlays and chart ergonomics |
| [CoinGlass](https://www.coinglass.com/) | Derivatives and funding comparisons; no fabricated liquidation heatmaps |
| [DeFi Saver](https://defisaver.com/) | Position health, corrective action simulation; no automatic transactions now |

## 4. Architecture and state contracts (P0)

Use existing Next.js route handlers/BFF and monorepo packages. Suggested new `packages/babygecko` pure TS (intent, context, ranker, templates, schema, capabilities), frontend `apps/web/src/components/babygecko` and `apps/web/src/lib/workspace-context.ts`. Names are proposals; inspect current conventions and adapt rather than duplicating modules. Existing `@axior/intelligence`, `@axior/coingecko`, `@axior/financial-engine`, `@axior/asset-registry`, `@axior/strategy`, `@axior/alerts` and read-only Solana adapters remain sources of truth.

```mermaid
flowchart TD
  C[Active route / asset / timeframe / article / wallet] --> X[Typed context store]
  U[Chat or voice transcript] --> I[Deterministic intent resolver]
  X --> I
  X --> R[Context insight scheduler: foreground only]
  I --> E[Read-only analytics and existing API wrappers]
  R --> E
  E --> F[Evidence envelope and deterministic summary]
  F --> B[BabyGecko bubble or chat]
  I --> A[Validated UI action dispatcher]
  F --> A
  A --> W[Chart / navigation / filters / research]
```

No path from `babygecko` to financial mutations. Enforce via dependency lint/import-graph tests AND runtime action validation. Typed action union is the only way assistant controls workspace. No free-form dynamic tool names, eval, arbitrary URLs, generated SQL or provider calls. Server checks schema/ranges, asset ID, entitlement and rate limits independently. UI actions must validate context revision when results return. Existing execution modules must not import assistant to authorize a transaction.

```ts
// Illustrative contracts; extend existing Finding instead of creating incompatible types.
type AssetRef = { chain: string; mint?: string; coinId?: string; pool?: string;
  kind: 'native'|'spl'|'token2022'|'rwa'|'global'; canonicalId: string };
type MarketRef = { base: AssetRef; quote?: AssetRef; pool?: string;
  venue?: string; instrument: 'spot'|'perp'|'reference' };
type WorkspaceContext = { version: number; page: string; market?: MarketRef;
  timeframe?: string; selectedArticleId?: string; walletPublicKey?: string;
  portfolioMode: 'demo'|'live'|'none'; strategyId?: string; quotePreviewId?: string;
  visible: boolean; walletDialogOpen: boolean; locale: string };
type Evidence<T> = { id: string; value: T|null; availability: string;
  sources: { provider: string; endpoint: string; fetchedAt: string;
    sourceTimestamp: string|null; url?: string }[];
  method: string; computedAt: string; caveats: string[]; coverage?: string };
type WorkspaceAction =
  | { type:'SET_TIMEFRAME'; timeframe:string; marketId:string; contextVersion:number }
  | { type:'DRAW_ZONES'; marketId:string; timeframe:string; evidenceId:string; contextVersion:number }
  | { type:'TOGGLE_INDICATOR'; indicator:'RSI'|'MACD'|'EMA'|'ATR'|'BOLLINGER'|'VWAP'; contextVersion:number }
  | { type:'CLEAR_ASSISTANT_OVERLAYS'; contextVersion:number }
  | { type:'OPEN_ASSET'; asset:AssetRef; contextVersion:number }
  | { type:'OPEN_RESEARCH_SECTION'; section:string; contextVersion:number }
  | { type:'APPLY_SCANNER_FILTERS'; filters:Record<string,unknown>; contextVersion:number }
  | { type:'OPEN_EXECUTION_REPORT'; receiptId:string; contextVersion:number };
```

Evidence availability distinguishes AVAILABLE, PARTIAL, EMPTY, STALE, ASSET_UNSUPPORTED, ENTITLEMENT_DENIED, AUTH_FAILURE, RATE_LIMITED, TEMPORARY_FAILURE, NOT_COLLECTED, NOT_CONFIGURED, NOT_IMPLEMENTED, MARKET_CLOSED. Reuse existing enum mapping. `sourceTimestamp` unknown is not current time. Numeric zero is valid, null is unknown. Use typed fixed-point money, validated units and timestamped inputs; no JS float for money-critical accounting. Rank insights by current context, materiality, recency, coverage and dedupe. Risk urgency must not be represented as an unsupported probability. Templates may say “observed” or “estimated”; no predictive confidence claims. Cap compact summary at 1–2 lines; expanded brief max 3–5 findings with evidence expansion.

**State:** central client store from actual router/selection events, no screen scraping or generic tracking of all user input. Chat history scoped to browser account/session and active context, with explicit “previous topic” labels. Anonymous persistence local, clear history option, account changes invalidate private context. Do not send wallet details or chat text to any LLM. Use server APIs only for necessary data retrieval. No background job dependency. `AbortController`, request keys, contextVersion and stale response guards for every navigation/asset change.

## 5. Deterministic conversational command engine (P0)

### 5.1 Intent extraction, not keyword-triggered blind execution

The user may type one word, a sentence or 1,000 words. Process the entire supported message (at least 1,000 words, bounded e.g. 32 KiB UTF-8 with explicit overflow error). Do not require an exact slash command. Use Unicode normalization, tokenization, alias dictionary, lexical patterns, number/unit parser, clause segmentation, proximity between verb and object, negation, simple typo correction and context resolution. Keep original input for display; never normalize case-sensitive mints or addresses. Strip/control sanitize rendered output; treat all content as untrusted data. Avoid matching `support` inside `unsupported`, `resistance` inside unrelated quoted text, `SOL` as substring in another word, or incidental keyword mentions in long paragraphs. A standalone “support”, “resistance”, “RSI”, “analyze Bitcoin” is a valid command in the right context. Asset aliases support canonical ID, common names, symbols and safe lookup. Prefer precise matches; fuzzy matches never silently choose an ambiguous asset.

Pipeline:
1. Normalize text and extract tokens, clauses, numeric phrases, quoted examples, negation and explicit action cues. Handle case, hyphens, punctuation, `s/r`, `SR`, `S&R`, “levels”, “floor”, “ceiling”, “one hour”, “hourly”, “60 min”, “1h”, “two hours”, “2 hour”, “three-hour”, “4H”, “daily”, “weekly”. English first; support selected Hindi/Hinglish terms where tested (e.g. `support resistance dikhao`, `BTC ka analysis`, `ek ghanta`). Do not claim arbitrary multilingual comprehension.
2. Find candidate intents with aliases, positive scope, action target and parameter binding. Recognize clear standalone commands. Exclude quoted examples, negated or hypothetical actions unless the user explicitly requests a hypothetical calculation. Requests to buy/sell are NOT supported execution intents.
3. Resolve asset(s) by explicit reference first; otherwise active market or previous unambiguous chat context. On news page `this` means selected article; `my portfolio` means currently connected account or demo depending on mode. If asset unknown, ask via compact choices. If multiple assets are specified for comparison, retain all; if ambiguous ticker collision, return search choices.
4. Resolve timeframe per action clause. Explicit timeframe takes precedence. If none, use current chart timeframe for that same asset; otherwise previous relevant timeframe or a disclosed default, e.g. 1D research. Never silently substitute 4H for 3H. Multiple clearly requested timeframes produce a comparison/overlay set with labeled sources. Conflicting instructions without resolution require clarification, not “last timeframe always wins.”
5. Parse filters and values: dollars/percent/bps, 100k/1m, 1 lakh/10 lakh only where unit is unambiguous, relative movement, thresholds, duration and quote currency. Validate ranges; no negative liquidity, unknown currencies or unbounded fan-out. Present interpreted filters for review.
6. Decide `SUPPORTED`, `PARTIAL`, `AMBIGUOUS`, `UNSUPPORTED` with reason codes. Internal match confidence is rule-derived, not model probability. A supported unambiguous read-only request may execute immediately. For partial requests, run only safe independent clear tasks, state unhandled portions. For unclear intent, don't make changes. Provide context-specific suggestions.
7. Retrieve only necessary data, run pure analytics, return evidence plus typed UI actions. No free-text generated SQL, arbitrary HTTP, LLM calls or transactions. Apply chart/UI action only if active context still matches; if user navigated away, keep answer labeled as old topic and offer explicit apply/open action.
8. Return human-readable concise response; show expandable source/method/caveat. Suggested follow-ups are genuine supported intents, not decorative buttons.

Suggested contracts:

```ts
type IntentKind = 'ANALYZE_ASSET'|'DRAW_LEVELS'|'SHOW_INDICATOR'|'DRAW_FIBONACCI'
 |'ANALYZE_TREND'|'COMPARE_ASSETS'|'SUMMARIZE_NEWS'|'SHOW_EVENTS'
 |'EXPLAIN_MOVE'|'WALLET_RESEARCH'|'PORTFOLIO_BRIEF'|'PORTFOLIO_STRESS'
 |'SCAN_MARKETS'|'TOKEN_HEALTH'|'FUNDING_COMPARE'|'RWA_ANALYSIS'
 |'LP_ANALYSIS'|'EXECUTION_REPORT'|'STRATEGY_REPORT'|'REPLAY'|'CLEAR_OVERLAYS';
type ParsedIntent = {kind:IntentKind; assets:AssetRef[]; timeframe?:string;
... 340 lines not shown ...

> **[Truncated in this copy]** The rest of the spec (≈340 lines: remainder of §5 and later sections) was not available to the implementation agent. See docs/BABYGECKO_CORE_STATUS.md for what was built against the available sections.
