CREATE TYPE "public"."demo_ledger_type" AS ENUM('INITIAL_BALANCE', 'RESET', 'TRADE_DEBIT', 'TRADE_CREDIT', 'FEE', 'ORDER_RESERVE', 'ORDER_RELEASE', 'MARGIN_LOCK', 'MARGIN_RELEASE', 'REALIZED_PNL', 'FUNDING', 'LIQUIDATION');--> statement-breakpoint
CREATE TYPE "public"."exec_state" AS ENUM('DRAFT', 'QUOTED', 'VALIDATED', 'AWAITING_SIGNATURE', 'SIGNED', 'SUBMITTED', 'CONFIRMING', 'CONFIRMED', 'SETTLED', 'REJECTED', 'EXPIRED', 'FAILED', 'UNKNOWN', 'PARTIALLY_FILLED', 'CANCELLED', 'RECONCILIATION_REQUIRED');--> statement-breakpoint
CREATE TYPE "public"."severity" AS ENUM('INFO', 'WARNING', 'CRITICAL');--> statement-breakpoint
CREATE TYPE "public"."side" AS ENUM('BUY', 'SELL', 'LONG', 'SHORT');--> statement-breakpoint
CREATE TYPE "public"."trading_mode" AS ENUM('LIVE', 'DEMO', 'FORK', 'DEVNET');--> statement-breakpoint
CREATE TYPE "public"."verification_status" AS ENUM('VERIFIED', 'UNVERIFIED', 'MISMATCH', 'FAILED');--> statement-breakpoint
CREATE TABLE "alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"condition" jsonb NOT NULL,
	"kind" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_usage" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"endpoint" text NOT NULL,
	"status" integer NOT NULL,
	"cache_status" text,
	"latency_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "asset_issuers" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"coingecko_issuer_id" text,
	"backing_methodology" text,
	"custody" text,
	"redemption" text,
	"jurisdictions" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assets" (
	"id" text PRIMARY KEY NOT NULL,
	"network" text NOT NULL,
	"mint" text NOT NULL,
	"token_program" text NOT NULL,
	"decimals" integer NOT NULL,
	"symbol" text NOT NULL,
	"name" text NOT NULL,
	"coingecko_id" text,
	"coingecko_rwa_id" text,
	"issuer_id" text,
	"underlying" text,
	"categories" jsonb NOT NULL,
	"transfer_restrictions" text,
	"verification" "verification_status" DEFAULT 'UNVERIFIED' NOT NULL,
	"sources" jsonb NOT NULL,
	"last_verified_at" timestamp with time zone,
	CONSTRAINT "assets_decimals" CHECK ("assets"."decimals" BETWEEN 0 AND 18)
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"subject" text,
	"details" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automation_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet_id" uuid NOT NULL,
	"scope" jsonb NOT NULL,
	"limits" jsonb NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "backtest_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"strategy_id" uuid NOT NULL,
	"data_source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"result" jsonb,
	"in_sample" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"initial_balance" numeric(38, 18) NOT NULL,
	"cash" numeric(38, 18) NOT NULL,
	"reserved_cash" numeric(38, 18) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demo_cash_nonneg" CHECK ("demo_accounts"."cash" >= 0),
	CONSTRAINT "demo_reserved_nonneg" CHECK ("demo_accounts"."reserved_cash" >= 0)
);
--> statement-breakpoint
CREATE TABLE "demo_ledger" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"type" "demo_ledger_type" NOT NULL,
	"cash_delta" numeric(38, 18) NOT NULL,
	"cash_after" numeric(38, 18) NOT NULL,
	"ref" text,
	"note" text,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "demo_ledger_cash_after_nonneg" CHECK ("demo_ledger"."cash_after" >= 0)
);
--> statement-breakpoint
CREATE TABLE "demo_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"client_order_id" text NOT NULL,
	"kind" text NOT NULL,
	"side" "side" NOT NULL,
	"asset_id" text NOT NULL,
	"quantity" numeric(38, 18) NOT NULL,
	"limit_price" numeric(38, 18),
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_positions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"asset_id" text NOT NULL,
	"side" "side" NOT NULL,
	"size" numeric(38, 18) NOT NULL,
	"entry_price" numeric(38, 18) NOT NULL,
	"collateral" numeric(38, 18) NOT NULL,
	"leverage" numeric(10, 4) NOT NULL,
	"status" text NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	"realized_pnl" numeric(38, 18)
);
--> statement-breakpoint
CREATE TABLE "execution_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"venue" text NOT NULL,
	"input_mint" text NOT NULL,
	"output_mint" text NOT NULL,
	"requested_in_atomic" numeric(40, 0) NOT NULL,
	"actual_in_atomic" numeric(40, 0),
	"actual_out_atomic" numeric(40, 0),
	"reference_price" numeric(38, 18),
	"reference_source" text,
	"executed_price" numeric(38, 18),
	"network_fee_lamports" numeric(40, 0),
	"trading_fee" numeric(38, 18),
	"integrator_fee" numeric(38, 18),
	"estimated_slippage_bps" numeric(12, 4),
	"realized_slippage_bps" numeric(12, 4),
	"signature" text,
	"submitted_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"settlement_state" "exec_state" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"transaction_id" uuid,
	"quantity" numeric(38, 18) NOT NULL,
	"price" numeric(38, 18) NOT NULL,
	"fee" numeric(38, 18) NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "funding_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"venue_id" text NOT NULL,
	"symbol" text NOT NULL,
	"underlying" text NOT NULL,
	"periodic_rate" numeric(38, 18),
	"interval_hours" numeric(10, 4),
	"open_interest_usd" numeric(38, 18),
	"index_price" numeric(38, 18),
	"mark_price" numeric(38, 18),
	"source" text NOT NULL,
	"observed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lending_positions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet_id" uuid NOT NULL,
	"protocol" text NOT NULL,
	"supplied_usd" numeric(38, 18),
	"borrowed_usd" numeric(38, 18),
	"health_factor" numeric(38, 18),
	"observed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"market_key" text NOT NULL,
	"source" text NOT NULL,
	"price" numeric(38, 18),
	"volume_24h" numeric(38, 18),
	"market_cap" numeric(38, 18),
	"observed_at" timestamp with time zone NOT NULL,
	"raw" jsonb
);
--> statement-breakpoint
CREATE TABLE "markets" (
	"id" text PRIMARY KEY NOT NULL,
	"venue_id" text NOT NULL,
	"base_asset_id" text,
	"quote_asset_id" text,
	"instrument" text NOT NULL,
	"venue_market_id" text,
	"status" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"channels" jsonb NOT NULL,
	"min_severity" "severity" DEFAULT 'WARNING' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"from_state" "exec_state",
	"to_state" "exec_state" NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"wallet_id" uuid,
	"mode" "trading_mode" NOT NULL,
	"idempotency_key" text NOT NULL,
	"market_id" text,
	"side" "side" NOT NULL,
	"order_type" text NOT NULL,
	"quote_id" uuid,
	"state" "exec_state" DEFAULT 'DRAFT' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portfolio_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"wallet_id" uuid NOT NULL,
	"net_equity_usd" numeric(38, 18),
	"gross_exposure_usd" numeric(38, 18),
	"collateral_usd" numeric(38, 18),
	"observed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "position_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"position_id" uuid NOT NULL,
	"mark_price" numeric(38, 18),
	"unrealized_pnl" numeric(38, 18),
	"funding_accrued" numeric(38, 18),
	"liquidation_price" numeric(38, 18),
	"observed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "positions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet_id" uuid NOT NULL,
	"venue_id" text NOT NULL,
	"market_id" text NOT NULL,
	"side" "side" NOT NULL,
	"size" numeric(38, 18) NOT NULL,
	"entry_price" numeric(38, 18) NOT NULL,
	"collateral" numeric(38, 18) NOT NULL,
	"venue_reported" jsonb,
	"opened_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"input_mint" text NOT NULL,
	"output_mint" text NOT NULL,
	"in_amount_atomic" numeric(40, 0) NOT NULL,
	"out_amount_atomic" numeric(40, 0) NOT NULL,
	"min_out_atomic" numeric(40, 0) NOT NULL,
	"slippage_bps" integer NOT NULL,
	"raw" jsonb NOT NULL,
	"quoted_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "quotes_amounts_pos" CHECK ("quotes"."in_amount_atomic" > 0 AND "quotes"."out_amount_atomic" >= 0),
	CONSTRAINT "quotes_slippage" CHECK ("quotes"."slippage_bps" BETWEEN 0 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "risk_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"wallet_id" uuid,
	"kind" text NOT NULL,
	"severity" "severity" NOT NULL,
	"dedupe_key" text NOT NULL,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet_id" uuid NOT NULL,
	"nonce" text NOT NULL,
	"domain" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "strategies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"name" text NOT NULL,
	"definition" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid,
	"mode" "trading_mode" NOT NULL,
	"cluster" text NOT NULL,
	"signature" text,
	"state" "exec_state" NOT NULL,
	"submitted_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"slot" numeric(20, 0),
	"error" jsonb,
	"simulation" jsonb
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"display_name" text
);
--> statement-breakpoint
CREATE TABLE "venues" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"program_ids" jsonb,
	"operational" boolean DEFAULT false NOT NULL,
	"verified_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "wallets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"chain" text DEFAULT 'solana' NOT NULL,
	"address" text NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallets_solana_addr" CHECK ("wallets"."chain" <> 'solana' OR "wallets"."address" ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$')
);
--> statement-breakpoint
CREATE TABLE "watchlists" (
	"user_id" uuid NOT NULL,
	"market_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "watchlists_user_id_market_key_pk" PRIMARY KEY("user_id","market_key")
);
--> statement-breakpoint
CREATE TABLE "workspace_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"layout" jsonb NOT NULL,
	"density" text DEFAULT 'comfortable' NOT NULL,
	"theme" text DEFAULT 'dark' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_issuer_id_asset_issuers_id_fk" FOREIGN KEY ("issuer_id") REFERENCES "public"."asset_issuers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_policies" ADD CONSTRAINT "automation_policies_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backtest_runs" ADD CONSTRAINT "backtest_runs_strategy_id_strategies_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "public"."strategies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_accounts" ADD CONSTRAINT "demo_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_ledger" ADD CONSTRAINT "demo_ledger_account_id_demo_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."demo_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_orders" ADD CONSTRAINT "demo_orders_account_id_demo_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."demo_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_positions" ADD CONSTRAINT "demo_positions_account_id_demo_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."demo_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "execution_receipts" ADD CONSTRAINT "execution_receipts_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fills" ADD CONSTRAINT "fills_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fills" ADD CONSTRAINT "fills_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lending_positions" ADD CONSTRAINT "lending_positions_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markets" ADD CONSTRAINT "markets_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markets" ADD CONSTRAINT "markets_base_asset_id_assets_id_fk" FOREIGN KEY ("base_asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markets" ADD CONSTRAINT "markets_quote_asset_id_assets_id_fk" FOREIGN KEY ("quote_asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portfolio_snapshots" ADD CONSTRAINT "portfolio_snapshots_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_snapshots" ADD CONSTRAINT "position_snapshots_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "positions" ADD CONSTRAINT "positions_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "positions" ADD CONSTRAINT "positions_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_events" ADD CONSTRAINT "risk_events_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategies" ADD CONSTRAINT "strategies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watchlists" ADD CONSTRAINT "watchlists_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_preferences" ADD CONSTRAINT "workspace_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_usage_provider_time_idx" ON "api_usage" USING btree ("provider","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "assets_network_mint_uq" ON "assets" USING btree ("network","mint");--> statement-breakpoint
CREATE INDEX "assets_symbol_idx" ON "assets" USING btree ("symbol");--> statement-breakpoint
CREATE INDEX "audit_logs_time_idx" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "demo_ledger_account_seq_uq" ON "demo_ledger" USING btree ("account_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "demo_orders_client_uq" ON "demo_orders" USING btree ("account_id","client_order_id");--> statement-breakpoint
CREATE INDEX "funding_snapshots_venue_symbol_time_idx" ON "funding_snapshots" USING btree ("venue_id","symbol","observed_at");--> statement-breakpoint
CREATE INDEX "market_snapshots_key_time_idx" ON "market_snapshots" USING btree ("market_key","observed_at");--> statement-breakpoint
CREATE INDEX "markets_venue_idx" ON "markets" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "order_events_order_idx" ON "order_events" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_idempotency_uq" ON "orders" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "orders_wallet_idx" ON "orders" USING btree ("wallet_id");--> statement-breakpoint
CREATE UNIQUE INDEX "risk_events_dedupe_uq" ON "risk_events" USING btree ("dedupe_key");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_nonce_uq" ON "sessions" USING btree ("nonce");--> statement-breakpoint
CREATE INDEX "sessions_wallet_idx" ON "sessions" USING btree ("wallet_id");--> statement-breakpoint
CREATE UNIQUE INDEX "transactions_signature_uq" ON "transactions" USING btree ("signature");--> statement-breakpoint
CREATE UNIQUE INDEX "wallets_chain_address_uq" ON "wallets" USING btree ("chain","address");