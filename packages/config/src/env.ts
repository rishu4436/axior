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
  APP_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  DEFAULT_TRADING_MODE: z.enum(["demo", "live"]).default("demo"),
  LIVE_SOLANA_CLUSTER: z.literal("mainnet-beta").default("mainnet-beta"),
  SOLANA_MAINNET_RPC_URL: optionalUrl,
  FORK_RPC_URL: optionalUrl,
  DEVNET_RPC_URL: optionalUrl,
  MAINNET_BROADCAST_ENABLED: boolFlag,
  AUTONOMOUS_EXECUTION_ENABLED: boolFlag,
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

export function loadServerEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  const parsed = serverEnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid AXIOR environment: ${issues}`);
  }
  const env = parsed.data;
  // Hard safety rule for this milestone: broadcasting is not implemented and must remain disabled.
  if (env.MAINNET_BROADCAST_ENABLED) {
    throw new Error("MAINNET_BROADCAST_ENABLED=true is not permitted: live broadcasting has not passed the security release gate.");
  }
  if (env.AUTONOMOUS_EXECUTION_ENABLED) {
    throw new Error("AUTONOMOUS_EXECUTION_ENABLED=true is not permitted until scoped permissions are security-reviewed.");
  }
  // Fork execution exists only for a LOCAL Surfpool node; any other host is refused.
  if (env.FORK_RPC_URL) {
    const h = new URL(env.FORK_RPC_URL).hostname;
    if (!["127.0.0.1", "localhost", "[::1]", "::1"].includes(h)) throw new Error("FORK_RPC_URL must point at a loopback Surfpool node (127.0.0.1/localhost)");
  }
  return env;
}

/** Public, browser-safe runtime flags. Never include secrets here. */
export function publicFlags(env: ServerEnv) {
  return {
    appEnv: env.APP_ENV,
    defaultTradingMode: env.DEFAULT_TRADING_MODE,
    broadcastEnabled: env.MAINNET_BROADCAST_ENABLED,
    coingeckoPlan: resolveCoinGecko(env).plan,
    jupiterKeyConfigured: Boolean(env.JUPITER_API_KEY),
    pythHermesConfigured: Boolean(env.PYTH_HERMES_API_KEY),
    customRpcConfigured: Boolean(env.SOLANA_MAINNET_RPC_URL),
    defaultDemoBalance: env.DEFAULT_DEMO_BALANCE,
    forkExecutionConfigured: Boolean(env.FORK_RPC_URL),
  };
}
