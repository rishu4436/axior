import type { NextConfig } from "next";
import { execSync } from "node:child_process";

/** Public build identity (not secret): lets anyone verify which commit is deployed. */
function gitSha(): string {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA;
  try {
    return execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "unknown";
  }
}
const BUILD = {
  sha: gitSha(),
  ref: process.env.VERCEL_GIT_COMMIT_REF ?? "local",
  env: process.env.VERCEL_ENV ?? "local",
  builtAt: new Date().toISOString(),
};

const csp = [
  "default-src 'self'",
  // Next.js inline bootstrap scripts; tighten with nonces before public launch (see docs/SECURITY.md)
  "script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://coin-images.coingecko.com https://assets.coingecko.com https://static.datapi.jup.ag",
  "font-src 'self' data:",
  // Browser talks only to our own API. CoinGecko/Jupiter/RPC are called server-side.
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const config: NextConfig = {
  reactStrictMode: true,
  env: {
    NEXT_PUBLIC_BUILD_SHA: BUILD.sha,
    NEXT_PUBLIC_BUILD_REF: BUILD.ref,
    NEXT_PUBLIC_BUILD_ENV: BUILD.env,
    NEXT_PUBLIC_BUILT_AT: BUILD.builtAt,
    NEXT_PUBLIC_DEFAULT_TRADING_MODE: process.env.DEFAULT_TRADING_MODE === "live" ? "live" : "demo",
  },
  transpilePackages: ["@axior/alerts", "@axior/asset-registry", "@axior/babygecko", "@axior/coingecko", "@axior/config", "@axior/financial-engine", "@axior/intelligence", "@axior/lending", "@axior/perps", "@axior/paper-trading", "@axior/solana", "@axior/strategy"],
  serverExternalPackages: ["@jup-ag/lend", "@anchor-lang/core"],
  poweredByHeader: false,
  images: { remotePatterns: [{ protocol: "https", hostname: "coin-images.coingecko.com" }, { protocol: "https", hostname: "assets.coingecko.com" }] },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default config;
