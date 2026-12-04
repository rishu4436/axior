import type { NextConfig } from "next";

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
  transpilePackages: ["@axior/asset-registry", "@axior/coingecko", "@axior/config", "@axior/financial-engine", "@axior/paper-trading", "@axior/solana"],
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
