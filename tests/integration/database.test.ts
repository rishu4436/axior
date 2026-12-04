import { describe, expect, it, beforeAll } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

/** Applies the real Drizzle migrations to an in-process PostgreSQL (PGlite) and checks constraints. */
const dir = resolve(import.meta.dirname, "../../packages/database/migrations");
let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    const sql = readFileSync(resolve(dir, f), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) if (stmt.trim()) await db.exec(stmt);
  }
}, 60_000);

describe("database schema (migrated on real PostgreSQL via PGlite)", () => {
  it("creates every table required by spec §24", async () => {
    const r = await db.query<{ table_name: string }>("select table_name from information_schema.tables where table_schema='public'");
    const names = r.rows.map((x) => x.table_name);
    for (const t of ["users", "wallets", "sessions", "assets", "asset_issuers", "markets", "venues", "market_snapshots", "funding_snapshots", "watchlists", "quotes", "orders", "order_events", "transactions", "fills", "positions", "position_snapshots", "lending_positions", "portfolio_snapshots", "demo_accounts", "demo_ledger", "demo_orders", "demo_positions", "strategies", "backtest_runs", "risk_events", "alerts", "notification_preferences", "automation_policies", "execution_receipts", "workspace_preferences", "api_usage", "audit_logs"]) {
      expect(names).toContain(t);
    }
  });
  it("stores amounts as exact NUMERIC (no float drift)", async () => {
    const r = await db.query<{ v: string }>("insert into demo_accounts(initial_balance, cash) values ('10000', '0.1') returning (cash + 0.2)::text as v");
    expect(r.rows[0]!.v).toBe("0.300000000000000000");
  });
  it("rejects negative demo cash", async () => {
    await expect(db.query("insert into demo_accounts(initial_balance, cash) values (10000, -1)")).rejects.toThrow(/demo_cash_nonneg/);
  });
  it("enforces order idempotency keys", async () => {
    await db.query("insert into orders(mode, idempotency_key, side, order_type) values ('DEMO','k1','BUY','MARKET')");
    await expect(db.query("insert into orders(mode, idempotency_key, side, order_type) values ('DEMO','k1','BUY','MARKET')")).rejects.toThrow(/orders_idempotency_uq/);
  });
  it("rejects EVM-style addresses as Solana wallets", async () => {
    const u = await db.query<{ id: string }>("insert into users default values returning id");
    await expect(db.query("insert into wallets(user_id, chain, address) values ($1, 'solana', '0x52908400098527886E0F7030069857D2E4169EE7')", [u.rows[0]!.id])).rejects.toThrow(/wallets_solana_addr/);
  });
  it("rejects unique duplicate asset mints and out-of-range decimals", async () => {
    const base = "('x','solana','M1','T',6,'X','X','[]','[]')";
    await db.query(`insert into assets(id, network, mint, token_program, decimals, symbol, name, categories, sources) values ${base}`);
    await expect(db.query("insert into assets(id, network, mint, token_program, decimals, symbol, name, categories, sources) values ('y','solana','M1','T',6,'X','X','[]','[]')")).rejects.toThrow(/assets_network_mint_uq/);
    await expect(db.query("insert into assets(id, network, mint, token_program, decimals, symbol, name, categories, sources) values ('z','solana','M2','T',19,'X','X','[]','[]')")).rejects.toThrow(/assets_decimals/);
  });
});
