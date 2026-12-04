/**
 * AXIOR PostgreSQL schema (Drizzle). Financial amounts use NUMERIC(38,18)
 * (fixed point) — never float. Atomic token amounts use NUMERIC(40,0).
 * Source-of-truth split (spec §24): on-chain = settled ownership; venue =
 * position/margin; this DB = history, preferences, demo ledger, audit.
 */
import { pgTable, pgEnum, text, uuid, timestamp, integer, boolean, numeric, jsonb, bigserial, uniqueIndex, index, check, primaryKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const amount = (name: string) => numeric(name, { precision: 38, scale: 18 });
const atomic = (name: string) => numeric(name, { precision: 40, scale: 0 });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const created = () => ts("created_at").notNull().defaultNow();

export const tradingModeEnum = pgEnum("trading_mode", ["LIVE", "DEMO", "FORK", "DEVNET"]);
export const execStateEnum = pgEnum("exec_state", [
  "DRAFT", "QUOTED", "VALIDATED", "AWAITING_SIGNATURE", "SIGNED", "SUBMITTED", "CONFIRMING", "CONFIRMED", "SETTLED",
  "REJECTED", "EXPIRED", "FAILED", "UNKNOWN", "PARTIALLY_FILLED", "CANCELLED", "RECONCILIATION_REQUIRED",
]);
export const verificationEnum = pgEnum("verification_status", ["VERIFIED", "UNVERIFIED", "MISMATCH", "FAILED"]);
export const sideEnum = pgEnum("side", ["BUY", "SELL", "LONG", "SHORT"]);
export const severityEnum = pgEnum("severity", ["INFO", "WARNING", "CRITICAL"]);
export const demoLedgerTypeEnum = pgEnum("demo_ledger_type", [
  "INITIAL_BALANCE", "RESET", "TRADE_DEBIT", "TRADE_CREDIT", "FEE", "ORDER_RESERVE", "ORDER_RELEASE", "MARGIN_LOCK", "MARGIN_RELEASE", "REALIZED_PNL", "FUNDING", "LIQUIDATION",
]);

export const users = pgTable("users", { id: uuid("id").primaryKey().defaultRandom(), createdAt: created(), displayName: text("display_name") });

export const wallets = pgTable("wallets", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chain: text("chain").notNull().default("solana"),
  address: text("address").notNull(),
  verifiedAt: ts("verified_at"),
  createdAt: created(),
}, (t) => [uniqueIndex("wallets_chain_address_uq").on(t.chain, t.address), check("wallets_solana_addr", sql`${t.chain} <> 'solana' OR ${t.address} ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'`)]);

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  walletId: uuid("wallet_id").notNull().references(() => wallets.id, { onDelete: "cascade" }),
  nonce: text("nonce").notNull(),
  domain: text("domain").notNull(),
  issuedAt: ts("issued_at").notNull(),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
}, (t) => [uniqueIndex("sessions_nonce_uq").on(t.nonce), index("sessions_wallet_idx").on(t.walletId)]);

export const assetIssuers = pgTable("asset_issuers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  coingeckoIssuerId: text("coingecko_issuer_id"),
  backingMethodology: text("backing_methodology"),
  custody: text("custody"),
  redemption: text("redemption"),
  jurisdictions: jsonb("jurisdictions"),
  updatedAt: created(),
});

export const assets = pgTable("assets", {
  id: text("id").primaryKey(),
  network: text("network").notNull(),
  mint: text("mint").notNull(),
  tokenProgram: text("token_program").notNull(),
  decimals: integer("decimals").notNull(),
  symbol: text("symbol").notNull(),
  name: text("name").notNull(),
  coingeckoId: text("coingecko_id"),
  coingeckoRwaId: text("coingecko_rwa_id"),
  issuerId: text("issuer_id").references(() => assetIssuers.id),
  underlying: text("underlying"),
  categories: jsonb("categories").notNull(),
  transferRestrictions: text("transfer_restrictions"),
  verification: verificationEnum("verification").notNull().default("UNVERIFIED"),
  sources: jsonb("sources").notNull(),
  lastVerifiedAt: ts("last_verified_at"),
}, (t) => [uniqueIndex("assets_network_mint_uq").on(t.network, t.mint), check("assets_decimals", sql`${t.decimals} BETWEEN 0 AND 18`), index("assets_symbol_idx").on(t.symbol)]);

export const venues = pgTable("venues", { id: text("id").primaryKey(), name: text("name").notNull(), kind: text("kind").notNull(), programIds: jsonb("program_ids"), operational: boolean("operational").notNull().default(false), verifiedAt: ts("verified_at") });

export const markets = pgTable("markets", {
  id: text("id").primaryKey(),
  venueId: text("venue_id").notNull().references(() => venues.id),
  baseAssetId: text("base_asset_id").references(() => assets.id),
  quoteAssetId: text("quote_asset_id").references(() => assets.id),
  instrument: text("instrument").notNull(),
  venueMarketId: text("venue_market_id"),
  status: text("status").notNull(),
}, (t) => [index("markets_venue_idx").on(t.venueId)]);

export const marketSnapshots = pgTable("market_snapshots", {
  id: bigserial("id", { mode: "bigint" }).primaryKey(),
  marketKey: text("market_key").notNull(),
  source: text("source").notNull(),
  price: amount("price"),
  volume24h: amount("volume_24h"),
  marketCap: amount("market_cap"),
  observedAt: ts("observed_at").notNull(),
  raw: jsonb("raw"),
}, (t) => [index("market_snapshots_key_time_idx").on(t.marketKey, t.observedAt)]);

export const fundingSnapshots = pgTable("funding_snapshots", {
  id: bigserial("id", { mode: "bigint" }).primaryKey(),
  venueId: text("venue_id").notNull(),
  symbol: text("symbol").notNull(),
  underlying: text("underlying").notNull(),
  periodicRate: amount("periodic_rate"),
  intervalHours: numeric("interval_hours", { precision: 10, scale: 4 }),
  openInterestUsd: amount("open_interest_usd"),
  indexPrice: amount("index_price"),
  markPrice: amount("mark_price"),
  source: text("source").notNull(),
  observedAt: ts("observed_at").notNull(),
}, (t) => [index("funding_snapshots_venue_symbol_time_idx").on(t.venueId, t.symbol, t.observedAt)]);

export const watchlists = pgTable("watchlists", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  marketKey: text("market_key").notNull(),
  addedAt: created(),
}, (t) => [primaryKey({ columns: [t.userId, t.marketKey] })]);

export const quotes = pgTable("quotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  provider: text("provider").notNull(),
  inputMint: text("input_mint").notNull(),
  outputMint: text("output_mint").notNull(),
  inAmountAtomic: atomic("in_amount_atomic").notNull(),
  outAmountAtomic: atomic("out_amount_atomic").notNull(),
  minOutAtomic: atomic("min_out_atomic").notNull(),
  slippageBps: integer("slippage_bps").notNull(),
  raw: jsonb("raw").notNull(),
  quotedAt: ts("quoted_at").notNull(),
  expiresAt: ts("expires_at").notNull(),
}, (t) => [check("quotes_amounts_pos", sql`${t.inAmountAtomic} > 0 AND ${t.outAmountAtomic} >= 0`), check("quotes_slippage", sql`${t.slippageBps} BETWEEN 0 AND 10000`)]);

export const orders = pgTable("orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id),
  walletId: uuid("wallet_id").references(() => wallets.id),
  mode: tradingModeEnum("mode").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  marketId: text("market_id"),
  side: sideEnum("side").notNull(),
  orderType: text("order_type").notNull(),
  quoteId: uuid("quote_id").references(() => quotes.id),
  state: execStateEnum("state").notNull().default("DRAFT"),
  createdAt: created(),
  updatedAt: created(),
}, (t) => [uniqueIndex("orders_idempotency_uq").on(t.idempotencyKey), index("orders_wallet_idx").on(t.walletId)]);

export const orderEvents = pgTable("order_events", {
  id: bigserial("id", { mode: "bigint" }).primaryKey(),
  orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  fromState: execStateEnum("from_state"),
  toState: execStateEnum("to_state").notNull(),
  note: text("note"),
  at: created(),
}, (t) => [index("order_events_order_idx").on(t.orderId)]);

export const transactions = pgTable("transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id").references(() => orders.id),
  mode: tradingModeEnum("mode").notNull(),
  cluster: text("cluster").notNull(),
  signature: text("signature"),
  state: execStateEnum("state").notNull(),
  submittedAt: ts("submitted_at"),
  confirmedAt: ts("confirmed_at"),
  slot: numeric("slot", { precision: 20, scale: 0 }),
  error: jsonb("error"),
  simulation: jsonb("simulation"),
}, (t) => [uniqueIndex("transactions_signature_uq").on(t.signature)]);

export const fills = pgTable("fills", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id").notNull().references(() => orders.id),
  transactionId: uuid("transaction_id").references(() => transactions.id),
  quantity: amount("quantity").notNull(),
  price: amount("price").notNull(),
  fee: amount("fee").notNull(),
  at: ts("at").notNull(),
});

export const positions = pgTable("positions", {
  id: uuid("id").primaryKey().defaultRandom(),
  walletId: uuid("wallet_id").notNull().references(() => wallets.id),
  venueId: text("venue_id").notNull().references(() => venues.id),
  marketId: text("market_id").notNull(),
  side: sideEnum("side").notNull(),
  size: amount("size").notNull(),
  entryPrice: amount("entry_price").notNull(),
  collateral: amount("collateral").notNull(),
  venueReported: jsonb("venue_reported"),
  openedAt: ts("opened_at").notNull(),
  closedAt: ts("closed_at"),
});

export const positionSnapshots = pgTable("position_snapshots", {
  id: bigserial("id", { mode: "bigint" }).primaryKey(),
  positionId: uuid("position_id").notNull().references(() => positions.id, { onDelete: "cascade" }),
  markPrice: amount("mark_price"),
  unrealizedPnl: amount("unrealized_pnl"),
  fundingAccrued: amount("funding_accrued"),
  liquidationPrice: amount("liquidation_price"),
  observedAt: ts("observed_at").notNull(),
});

export const lendingPositions = pgTable("lending_positions", {
  id: uuid("id").primaryKey().defaultRandom(),
  walletId: uuid("wallet_id").notNull().references(() => wallets.id),
  protocol: text("protocol").notNull(),
  suppliedUsd: amount("supplied_usd"),
  borrowedUsd: amount("borrowed_usd"),
  healthFactor: amount("health_factor"),
  observedAt: ts("observed_at").notNull(),
});

export const portfolioSnapshots = pgTable("portfolio_snapshots", {
  id: bigserial("id", { mode: "bigint" }).primaryKey(),
  walletId: uuid("wallet_id").notNull().references(() => wallets.id),
  netEquityUsd: amount("net_equity_usd"),
  grossExposureUsd: amount("gross_exposure_usd"),
  collateralUsd: amount("collateral_usd"),
  observedAt: ts("observed_at").notNull(),
});

export const demoAccounts = pgTable("demo_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id),
  initialBalance: amount("initial_balance").notNull(),
  cash: amount("cash").notNull(),
  reservedCash: amount("reserved_cash").notNull().default("0"),
  createdAt: created(),
}, (t) => [check("demo_cash_nonneg", sql`${t.cash} >= 0`), check("demo_reserved_nonneg", sql`${t.reservedCash} >= 0`)]);

export const demoLedger = pgTable("demo_ledger", {
  id: bigserial("id", { mode: "bigint" }).primaryKey(),
  accountId: uuid("account_id").notNull().references(() => demoAccounts.id, { onDelete: "cascade" }),
  seq: integer("seq").notNull(),
  type: demoLedgerTypeEnum("type").notNull(),
  cashDelta: amount("cash_delta").notNull(),
  cashAfter: amount("cash_after").notNull(),
  ref: text("ref"),
  note: text("note"),
  at: ts("at").notNull(),
}, (t) => [uniqueIndex("demo_ledger_account_seq_uq").on(t.accountId, t.seq), check("demo_ledger_cash_after_nonneg", sql`${t.cashAfter} >= 0`)]);

export const demoOrders = pgTable("demo_orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id").notNull().references(() => demoAccounts.id, { onDelete: "cascade" }),
  clientOrderId: text("client_order_id").notNull(),
  kind: text("kind").notNull(),
  side: sideEnum("side").notNull(),
  assetId: text("asset_id").notNull(),
  quantity: amount("quantity").notNull(),
  limitPrice: amount("limit_price"),
  status: text("status").notNull(),
  createdAt: created(),
}, (t) => [uniqueIndex("demo_orders_client_uq").on(t.accountId, t.clientOrderId)]);

export const demoPositions = pgTable("demo_positions", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id").notNull().references(() => demoAccounts.id, { onDelete: "cascade" }),
  assetId: text("asset_id").notNull(),
  side: sideEnum("side").notNull(),
  size: amount("size").notNull(),
  entryPrice: amount("entry_price").notNull(),
  collateral: amount("collateral").notNull(),
  leverage: numeric("leverage", { precision: 10, scale: 4 }).notNull(),
  status: text("status").notNull(),
  openedAt: ts("opened_at").notNull(),
  closedAt: ts("closed_at"),
  realizedPnl: amount("realized_pnl"),
});

export const strategies = pgTable("strategies", { id: uuid("id").primaryKey().defaultRandom(), userId: uuid("user_id").references(() => users.id), name: text("name").notNull(), definition: jsonb("definition").notNull(), createdAt: created() });
export const backtestRuns = pgTable("backtest_runs", { id: uuid("id").primaryKey().defaultRandom(), strategyId: uuid("strategy_id").notNull().references(() => strategies.id), dataSource: text("data_source").notNull(), startedAt: created(), result: jsonb("result"), inSample: boolean("in_sample").notNull().default(true) });
export const riskEvents = pgTable("risk_events", { id: bigserial("id", { mode: "bigint" }).primaryKey(), walletId: uuid("wallet_id").references(() => wallets.id), kind: text("kind").notNull(), severity: severityEnum("severity").notNull(), dedupeKey: text("dedupe_key").notNull(), payload: jsonb("payload"), at: created() }, (t) => [uniqueIndex("risk_events_dedupe_uq").on(t.dedupeKey)]);
export const alerts = pgTable("alerts", { id: uuid("id").primaryKey().defaultRandom(), userId: uuid("user_id").references(() => users.id), condition: jsonb("condition").notNull(), kind: text("kind").notNull(), active: boolean("active").notNull().default(true), createdAt: created() });
export const notificationPreferences = pgTable("notification_preferences", { userId: uuid("user_id").primaryKey().references(() => users.id), channels: jsonb("channels").notNull(), minSeverity: severityEnum("min_severity").notNull().default("WARNING") });
export const automationPolicies = pgTable("automation_policies", { id: uuid("id").primaryKey().defaultRandom(), walletId: uuid("wallet_id").notNull().references(() => wallets.id), scope: jsonb("scope").notNull(), limits: jsonb("limits").notNull(), enabled: boolean("enabled").notNull().default(false), revokedAt: ts("revoked_at"), createdAt: created() });
export const executionReceipts = pgTable("execution_receipts", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id").notNull().references(() => orders.id),
  venue: text("venue").notNull(),
  inputMint: text("input_mint").notNull(),
  outputMint: text("output_mint").notNull(),
  requestedInAtomic: atomic("requested_in_atomic").notNull(),
  actualInAtomic: atomic("actual_in_atomic"),
  actualOutAtomic: atomic("actual_out_atomic"),
  referencePrice: amount("reference_price"),
  referenceSource: text("reference_source"),
  executedPrice: amount("executed_price"),
  networkFeeLamports: atomic("network_fee_lamports"),
  tradingFee: amount("trading_fee"),
  integratorFee: amount("integrator_fee"),
  estimatedSlippageBps: numeric("estimated_slippage_bps", { precision: 12, scale: 4 }),
  realizedSlippageBps: numeric("realized_slippage_bps", { precision: 12, scale: 4 }),
  signature: text("signature"),
  submittedAt: ts("submitted_at"),
  confirmedAt: ts("confirmed_at"),
  settlementState: execStateEnum("settlement_state").notNull(),
});
export const workspacePreferences = pgTable("workspace_preferences", { userId: uuid("user_id").primaryKey().references(() => users.id), layout: jsonb("layout").notNull(), density: text("density").notNull().default("comfortable"), theme: text("theme").notNull().default("dark"), updatedAt: created() });
export const apiUsage = pgTable("api_usage", { id: bigserial("id", { mode: "bigint" }).primaryKey(), provider: text("provider").notNull(), endpoint: text("endpoint").notNull(), status: integer("status").notNull(), cacheStatus: text("cache_status"), latencyMs: integer("latency_ms"), at: created() }, (t) => [index("api_usage_provider_time_idx").on(t.provider, t.at)]);
export const auditLogs = pgTable("audit_logs", { id: bigserial("id", { mode: "bigint" }).primaryKey(), actor: text("actor").notNull(), action: text("action").notNull(), subject: text("subject"), details: jsonb("details"), at: created() }, (t) => [index("audit_logs_time_idx").on(t.at)]);
