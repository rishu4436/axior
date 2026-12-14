import { z } from "zod";

const boolFlag = z
  .enum(["true", "false", ""])
  .optional()
  .transform((v) => v === "true");

const optionalUrl = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined))
  .pipe(z.string().url().optional());

const optionalInt = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? Number(v) : undefined))
  .pipe(z.number().int().positive().optional());

export const serverEnvSchema = z.object({
  APP_ENV: z.enum(["development", "test", "staging", "qa", "production"]).default("development"),
  DEFAULT_TRADING_MODE: z.enum(["demo", "live"]).default("demo"),
  LIVE_SOLANA_CLUSTER: z.literal("mainnet-beta").default("mainnet-beta"),
  SOLANA_MAINNET_RPC_URL: optionalUrl,
  FORK_RPC_URL: optionalUrl,
  DEVNET_RPC_URL: optionalUrl,
  MAINNET_BROADCAST_ENABLED: boolFlag,
  /** Additional opt-in for opening or increasing leveraged positions. Closing uses the global gate. */
  LIVE_PERPS_ENABLED: boolFlag,
  AUTONOMOUS_EXECUTION_ENABLED: boolFlag,
  // Public user-signed mainnet execution (docs/SECURITY.md "Live mainnet execution"). MAINNET_BROADCAST_ENABLED is the
  // kill switch; it only takes effect together with a ticket secret. Guardrails default conservative.
  EXECUTION_TICKET_SECRET: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  LIVE_MAX_TX_USD: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)).pipe(z.string().regex(/^\d{1,6}(\.\d{1,2})?$/, "LIVE_MAX_TX_USD must be a USD amount").optional()),
  LIVE_MAX_SLIPPAGE_BPS: optionalInt,
  LIVE_SUBMIT_PER_MIN: optionalInt,
  // Restricted mainnet QA environment (docs/MAINNET_QA_PLAN.md). Every flag defaults OFF; see resolveQa().
  QA_MODE: boolFlag,
  QA_WALLET_ALLOWLIST: z.string().optional(),
  QA_TOTAL_CAP_USD: z.string().optional(),
  QA_PER_TX_CAP_USD: z.string().optional(),
  QA_MAX_TX_COUNT: optionalInt,
  QA_KILL_SWITCH: boolFlag,
  QA_KILL_FILE: z.string().optional(),
  QA_LEDGER_PATH: z.string().optional(),
  COINGECKO_API_KEY: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  COINGECKO_API_PLAN: z.enum(["keyless", "demo", "pro", ""]).optional().transform((v) => (v ? v : undefined)),
  COINGECKO_API_BASE_URL: optionalUrl,
  COINGECKO_RATE_LIMIT_PER_MIN: optionalInt,
  COINGECKO_MONTHLY_CREDIT_BUDGET: optionalInt,
  JUPITER_API_KEY: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  PYTH_HERMES_API_KEY: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  DATABASE_URL: optionalUrl,
  REDIS_URL: optionalUrl,
  POSTGRES_URL: optionalUrl,
  KV_REST_API_URL: optionalUrl,
  KV_REST_API_TOKEN: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  UPSTASH_REDIS_REST_URL: optionalUrl,
  UPSTASH_REDIS_REST_TOKEN: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  CRON_SECRET: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  /** Optional AI interpretation (phase 5). Absent = disabled; core intelligence never depends on it. */
  AI_PROVIDER: z.enum(["openai-compatible", ""]).optional().transform((v) => (v ? v : undefined)),
  AI_BASE_URL: optionalUrl,
  AI_API_KEY: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  AI_MODEL: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  DEFAULT_DEMO_BALANCE: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : "10000"))
    .pipe(z.string().regex(/^\d+(\.\d+)?$/, "DEFAULT_DEMO_BALANCE must be a positive decimal")),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export type CoinGeckoPlan = "keyless" | "demo" | "pro";

export interface CoinGeckoConfig {
  plan: CoinGeckoPlan;
  baseUrl: string;
  apiKey?: string;
  /** Header name used to authenticate, if any. */
  authHeader?: "x-cg-demo-api-key" | "x-cg-pro-api-key";
  ratePerMinute: number;
  monthlyCreditBudget?: number;
}

/** Resolve CoinGecko plan, base URL and auth header per docs.coingecko.com authentication pages. */
export function resolveCoinGecko(env: ServerEnv): CoinGeckoConfig {
  const key = env.COINGECKO_API_KEY;
  let plan: CoinGeckoPlan = env.COINGECKO_API_PLAN as CoinGeckoPlan | undefined ?? (key ? (env.COINGECKO_API_BASE_URL?.includes("pro-api") ? "pro" : "demo") : "keyless");
  if (!key) plan = "keyless";
  const baseUrl = plan === "pro" ? env.COINGECKO_API_BASE_URL ?? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
  if (plan === "pro" && !baseUrl.includes("pro-api.coingecko.com")) {
    throw new Error("COINGECKO pro plan requires base URL https://pro-api.coingecko.com/api/v3 (error 10010)");
  }
  return {
    plan,
    baseUrl,
    apiKey: key,
    authHeader: plan === "pro" ? "x-cg-pro-api-key" : plan === "demo" ? "x-cg-demo-api-key" : undefined,
    // Demo plan: 100 calls/min (docs). Keyless is IP-limited and undocumented; stay conservative.
    ratePerMinute: env.COINGECKO_RATE_LIMIT_PER_MIN ?? (plan === "pro" ? 500 : plan === "demo" ? 90 : 20),
    monthlyCreditBudget: env.COINGECKO_MONTHLY_CREDIT_BUDGET,
  };
}

/** Hard ceiling on the owner's mainnet QA allocation (USD). No configuration can raise it. */
export const QA_HARD_TOTAL_CAP_USD = 50;

export interface QaConfig {
  enabled: boolean;
  allowlist: string[];
  totalCapUsd: string;
  perTxCapUsd: string;
  maxTxCount: number;
  killSwitch: boolean;
  killFile: string;
  ledgerPath: string;
}

const BASE58_ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const USD = /^\d{1,3}(\.\d{1,2})?$/;

/**
 * Resolve the restricted QA configuration. Disabled unless QA_MODE=true, and then it only boots when ALL hold:
 * APP_ENV=qa, not on Vercel (a serverless deployment has no strongly consistent spend ledger, and the public
 * production deployment must never broadcast), a non-empty wallet allowlist, a total cap <= QA_HARD_TOTAL_CAP_USD
 * and a per-transaction cap <= the total cap, and no fork RPC configured (classifications are never mixed).
 */
export function resolveQa(env: ServerEnv, source: Record<string, string | undefined> = process.env): QaConfig {
  const off: QaConfig = { enabled: false, allowlist: [], totalCapUsd: "0", perTxCapUsd: "0", maxTxCount: 0, killSwitch: true, killFile: ".qa/KILL", ledgerPath: ".qa/ledger.jsonl" };
  if (!env.QA_MODE) return off;
  const fail = (m: string): never => {
    throw new Error(`QA_MODE=true refused: ${m}`);
  };
  if (env.APP_ENV !== "qa") fail("APP_ENV must be 'qa'");
  if (source.VERCEL || source.VERCEL_ENV) fail("QA broadcasting is not supported on Vercel (serverless has no globally consistent spend ledger, and public production must never broadcast). Run it locally.");
  if (env.FORK_RPC_URL) fail("a QA environment must not also configure FORK_RPC_URL (FORK and MAINNET_SETTLED results are never mixed)");
  const allowlist = (env.QA_WALLET_ALLOWLIST ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (allowlist.length === 0 || allowlist.length > 4) fail("QA_WALLET_ALLOWLIST must list 1 to 4 owner wallet addresses");
  for (const a of allowlist) if (!BASE58_ADDR.test(a)) fail(`QA_WALLET_ALLOWLIST contains an invalid address`);
  const total = env.QA_TOTAL_CAP_USD ?? String(QA_HARD_TOTAL_CAP_USD);
  const perTx = env.QA_PER_TX_CAP_USD ?? "6";
  if (!USD.test(total) || Number(total) <= 0 || Number(total) > QA_HARD_TOTAL_CAP_USD) fail(`QA_TOTAL_CAP_USD must be a positive USD amount <= ${QA_HARD_TOTAL_CAP_USD}`);
  if (!USD.test(perTx) || Number(perTx) <= 0 || Number(perTx) > Number(total)) fail("QA_PER_TX_CAP_USD must be positive and <= QA_TOTAL_CAP_USD");
  return {
    enabled: true,
    allowlist: [...new Set(allowlist)],
    totalCapUsd: total,
    perTxCapUsd: perTx,
    maxTxCount: env.QA_MAX_TX_COUNT ?? 20,
    killSwitch: env.QA_KILL_SWITCH,
    killFile: env.QA_KILL_FILE?.trim() || ".qa/KILL",
    ledgerPath: env.QA_LEDGER_PATH?.trim() || ".qa/ledger.jsonl",
  };
}

export function loadServerEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  const parsed = serverEnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid AXIOR environment: ${issues}`);
  }
  const env = parsed.data;
  // Public mainnet broadcast is user-signed only and never mixed with the restricted QA environment.
  if (env.MAINNET_BROADCAST_ENABLED && env.QA_MODE) {
    throw new Error("MAINNET_BROADCAST_ENABLED=true and QA_MODE=true are not permitted together (the QA gate is a separate, local environment).");
  }
  if (env.AUTONOMOUS_EXECUTION_ENABLED) {
    throw new Error("AUTONOMOUS_EXECUTION_ENABLED=true is not permitted until scoped permissions are security-reviewed.");
  }
  // Fork execution exists only for a LOCAL Surfpool node; any other host is refused.
  if (env.FORK_RPC_URL) {
    const h = new URL(env.FORK_RPC_URL).hostname;
    if (!["127.0.0.1", "localhost", "[::1]", "::1"].includes(h)) throw new Error("FORK_RPC_URL must point at a loopback Surfpool node (127.0.0.1/localhost)");
  }
  resolveQa(env, source); // throws on an unsafe QA configuration; a no-op when QA_MODE is off
  return env;
}

/** Default per-transaction notional ceiling for public mainnet execution (USD). */
export const LIVE_DEFAULT_MAX_TX_USD = "100";
/** Hard ceilings no configuration can raise. */
export const LIVE_HARD_MAX_TX_USD = 10_000;
export const LIVE_HARD_MAX_SLIPPAGE_BPS = 500;

export interface LiveConfig {
  /** Effective: the flag is on AND a ticket secret of >= 32 characters is configured. */
  enabled: boolean;
  perpsEnabled: boolean;
  reason: string;
  maxTxUsd: string;
  maxSlippageBps: number;
  submitPerMin: number;
}

/**
 * Resolve public user-signed mainnet execution. MAINNET_BROADCAST_ENABLED=false (or unset) is the kill switch.
 * Without a ticket secret the server cannot bind a signed transaction to the inspected one, so it stays off (fail closed).
 */
export function resolveLive(env: ServerEnv): LiveConfig {
  const maxTx = env.LIVE_MAX_TX_USD ?? LIVE_DEFAULT_MAX_TX_USD;
  const base = {
    perpsEnabled: false,
    maxTxUsd: Number(maxTx) > 0 && Number(maxTx) <= LIVE_HARD_MAX_TX_USD ? maxTx : LIVE_DEFAULT_MAX_TX_USD,
    maxSlippageBps: Math.min(env.LIVE_MAX_SLIPPAGE_BPS ?? 300, LIVE_HARD_MAX_SLIPPAGE_BPS),
    submitPerMin: Math.min(env.LIVE_SUBMIT_PER_MIN ?? 6, 60),
  };
  if (!env.MAINNET_BROADCAST_ENABLED) return { enabled: false, reason: "Mainnet broadcast is switched off (MAINNET_BROADCAST_ENABLED is not true).", ...base };
  if (!env.EXECUTION_TICKET_SECRET || env.EXECUTION_TICKET_SECRET.length < 32) return { enabled: false, reason: "Mainnet broadcast is off: EXECUTION_TICKET_SECRET (>= 32 chars) is not configured.", ...base };
  return { ...base, enabled: true, perpsEnabled: env.LIVE_PERPS_ENABLED, reason: "Mainnet execution requires an inspected, simulated transaction signed in your wallet." };
}

/** Public, browser-safe runtime flags. Never include secrets here. */
export function publicFlags(env: ServerEnv) {
  return {
    appEnv: env.APP_ENV,
    defaultTradingMode: env.DEFAULT_TRADING_MODE,
    broadcastEnabled: resolveLive(env).enabled,
    livePerpsEnabled: resolveLive(env).perpsEnabled,
    liveMaxTxUsd: resolveLive(env).maxTxUsd,
    qaMode: env.QA_MODE,
    coingeckoPlan: resolveCoinGecko(env).plan,
    jupiterKeyConfigured: Boolean(env.JUPITER_API_KEY),
    pythHermesConfigured: Boolean(env.PYTH_HERMES_API_KEY),
    customRpcConfigured: Boolean(env.SOLANA_MAINNET_RPC_URL),
    defaultDemoBalance: env.DEFAULT_DEMO_BALANCE,
    forkExecutionConfigured: Boolean(env.FORK_RPC_URL),
  };
}
