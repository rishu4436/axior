import type { Development } from "./move-evidence";

// Only exact CoinGecko identities are accepted. Stock events belong to the
// underlying company. The wrapper has no independent earnings calendar.
const micron =
  "https://investors.micron.com/news/press-release/2026/Micron-Technology-to-Report-Fiscal-First-Quarter-Results-on-December-17-2026/default.aspx";
const nike =
  "https://investors.nike.com/news-events/press-releases/detail/580/nike-inc-announces-second-quarter-fiscal-2027-earnings-and-conference-call";
type Issuer = { name: string; day: string; url: string; upcoming?: boolean; feed?: string };
const micronReport = {
  name: "Micron",
  day: "2026-12-17",
  url: micron,
  upcoming: true,
  feed: "https://investors.micron.com/rss/pressrelease.aspx",
};
const nikeReport = { name: "Nike", day: "2026-12-17", url: nike, upcoming: true };
export const issuers = new Map<string, Issuer>([
  ["micron-technology-xstock", micronReport],
  ["micron-technology-ondo-tokenized-stock", micronReport],
  ["nike-xstock", nikeReport],
  ["nike-ondo-tokenized-stock", nikeReport],
  [
    "apple-xstock",
    {
      name: "Apple",
      day: "2026-11-02",
      url: "https://www.apple.com/newsroom/2026/11/apple-reports-fourth-quarter-results/",
      feed: "https://www.apple.com/newsroom/rss-feed.rss",
    },
  ],
  [
    "nvidia-xstock",
    {
      name: "NVIDIA",
      day: "2026-11-17",
      url: "https://investor.nvidia.com/news/press-release-details/2026/NVIDIA-Announces-Financial-Results-for-Third-Quarter-Fiscal-2027/",
      feed: "https://investor.nvidia.com/rss/pressrelease.aspx",
    },
  ],
  [
    "tesla-xstock",
    {
      name: "Tesla",
      day: "2026-10-21",
      url: "https://ir.tesla.com/press-release/tesla-releases-third-quarter-2026-financial-results",
    },
  ],
  [
    "alphabet-xstock",
    {
      name: "Alphabet",
      day: "2026-10-28",
      url: "https://abc.xyz/investor/news/news-details/2026/Alphabet-Announces-Third-Quarter-2026-Results-2026-FCcqxfIfmh/default.aspx",
      feed: "https://abc.xyz/rss/pressrelease.aspx",
    },
  ],
  [
    "microsoft-xstock",
    {
      name: "Microsoft",
      day: "2026-10-28",
      url: "https://www.microsoft.com/en-us/Investor/earnings/FY-2027-Q1/press-release-webcast",
      feed: "https://news.microsoft.com/source/feed/",
    },
  ],
  [
    "coinbase-xstock",
    {
      name: "Coinbase",
      day: "2026-10-29",
      url: "https://investor.coinbase.com/news/news-details/2026/Coinbase-Q3-2026-Earnings-Show-All-time-high-Coinbase-One-Subscribers-and-Prediction-Markets-Surpassing-200-Million-in-Annualized-Revenue/default.aspx",
      feed: "https://investor.coinbase.com/rss/pressrelease.aspx",
    },
  ],
]);

export const projects = new Map([
  ["solana", "anza-xyz/agave"],
  ["bitcoin", "bitcoin/bitcoin"],
  ["ethereum", "ethereum/go-ethereum"],
  ["pyth-network", "pyth-network/pyth-crosschain"],
  ["jito-governance-token", "jito-foundation/jito-solana"],
  ["jito-staked-sol", "jito-foundation/jito-solana"],
  ["arbitrum", "OffchainLabs/nitro"],
  ["sui", "MystenLabs/sui"],
  ["uniswap", "Uniswap/v4-core"],
  ["chainlink", "smartcontractkit/chainlink"],
  ["raydium", "raydium-io/raydium-sdk-V2"],
  ["jupiter-exchange-solana", "jup-ag/jupiter-swap-api-client"],
]);
export interface CatalystFeed {
  updates: Development[];
  checkedAt: number;
  supply?: { month: string; amount: number; delta: number };
  earnings?: { day: string; url: string };
  unavailable: string[];
}
export type DateItem = { date: string; title: string; detail: string; source: string; url: string; link2?: string };
const localDate = (now: number, timeZone: string) => new Intl.DateTimeFormat("sv-SE", { timeZone }).format(now);

export function verifiedDates(coin: string | null, now: number, feed?: CatalystFeed) {
  const dates: DateItem[] = [];
  const today = localDate(now, "UTC");
  const issuer = issuers.get(coin ?? "");
  const us = localDate(now, "America/New_York");
  const scheduled = feed?.earnings ?? (issuer?.upcoming ? issuer : null);
  if (issuer && scheduled && scheduled.day >= us)
    dates.push({
      date: scheduled.day,
      title: issuer.name + " earnings · US date",
      source: issuer.name + " investor relations",
      url: scheduled.url,
      detail: "Underlying stock. Compare guidance with expectations and watch the token premium outside US hours.",
    });
  // Pyth specifies 42 months after the November 2023 launch. Month precision only.
  if (coin === "pyth-network" && today.slice(0, 7) <= "2027-05")
    dates.push({
      date: "2027-05",
      title: "PYTH · Final scheduled unlock",
      source: "Pyth token distribution",
      url: "https://docs.pyth.network/pyth-token/pyth-distribution",
      detail: "42 months from launch. Exact day unconfirmed. Check circulating supply and exchange inflows separately.",
    });
  if (coin === "arbitrum") {
    const datesLeft = ["2026-12-16", "2027-01-16", "2027-02-16", "2027-03-16"].filter((d) => d >= today);
    for (const date of datesLeft.slice(0, 2))
      dates.push({
        date,
        title: "ARB · Monthly vesting window",
        source: "Arbitrum DAO schedule",
        url: "https://docs.arbitrum.foundation/token-supply",
        link2: "https://blog.arbitrum.foundation/arbitrum-foundation-reports-first-half-2026-progress-update/",
        detail:
          "Projected from the monthly cadence for team and investors through March 2027. Vesting does not establish sales.",
      });
  }
  if (coin === "sui" && feed?.supply && feed.supply.month > today.slice(0, 7))
    dates.push({
      date: feed.supply.month,
      title: "SUI · Projected circulation",
      source: "Sui Foundation schedule",
      url: "https://www.sui.io/token-schedule",
      detail:
        Math.round(feed.supply.amount).toLocaleString("en-US") +
        " SUI projected in circulation, up " +
        Math.round(feed.supply.delta).toLocaleString("en-US") +
        " from the previous month. No precise unlock time.",
    });
  return dates;
}
