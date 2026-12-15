// Match the publisher from the destination, never from a user-supplied display name.
const outlets = new Map([
  ["coindesk.com", "CoinDesk"],
  ["theblock.co", "The Block"],
  ["decrypt.co", "Decrypt"],
  ["cointelegraph.com", "Cointelegraph"],
  ["reuters.com", "Reuters"],
  ["bloomberg.com", "Bloomberg"],
  ["coingecko.com", "CoinGecko"],
  ["blockworks.co", "Blockworks"],
  ["cryptoslate.com", "CryptoSlate"],
  ["panewslab.com", "PANews"],
  ["bitcoinmagazine.com", "Bitcoin Magazine"],
  ["sec.gov", "SEC"],
  ["ethereum.org", "Ethereum Foundation"],
  ["solana.com", "Solana"],
  ["unchainedcrypto.com", "Unchained"],
  ["thedefiant.io", "The Defiant"],
]);

export function publisher(link: string) {
  try {
    const url = new URL(link);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.pathname === "/") return null;
    return outlets.get(url.hostname.replace(/^www\./, "")) ?? null;
  } catch {
    return null;
  }
}

type Article = { title: string; url: string; posted_at: string; related_coin_ids?: string[] };
export function sourcedNews(articles: Article[], coin: string, now: number) {
  const seen = new Set<string>();
  return articles
    .flatMap((a) => {
      const source = publisher(a.url);
      const time = Date.parse(a.posted_at);
      if (
        !source ||
        !a.related_coin_ids?.includes(coin) ||
        !a.title.trim() ||
        !Number.isFinite(time) ||
        time > now ||
        now - time > 7 * 86400000
      )
        return [];
      return [{ title: a.title.trim(), url: a.url, source, time }];
    })
    .sort((a, b) => b.time - a.time)
    .filter((item) => {
      const title = item.title.toLowerCase().replace(/\s+/g, " ");
      const url = item.url.split(/[?#]/)[0]!;
      if (seen.has(title) || seen.has(url)) return false;
      seen.add(title);
      seen.add(url);
      return true;
    })
    .slice(0, 5);
}

export interface MarketContext {
  news: ReturnType<typeof sourcedNews> | null;
  newsAt: number | null;
  via: "CoinGecko" | "CoinDesk RSS";
  market: {
    id: string;
    price: number | null;
    change: number | null;
    cap: number | null;
    volume: number | null;
    at: string | null;
  }[];
}

export function watchFor(title: string) {
  if (/hack|exploit|breach|drain\b/i.test(title))
    return "Check the project’s incident report and whether withdrawals still work.";
  if (/unlock|vesting|emission/i.test(title))
    return "Compare newly circulating supply with spot volume. Check the issuer’s schedule.";
  if (/delist|listing|lists\b/i.test(title)) return "Check which pairs open or close and whether spreads change.";
  if (/upgrade|fork|mainnet/i.test(title)) return "Check the release notes for downtime and changes to deposits.";
  if (/\bETF\b|inflows?|outflows?/i.test(title)) return "Check whether fund flows persist and spot volume follows.";
  if (/lawsuit|\bSEC\b|court|regulat/i.test(title)) return "Check the filing for affected markets and effective dates.";
  return "Compare the timing with price and volume before attributing a move to this story.";
}

// Reviewed dates only. These are local calendar dates, not invented announcement timestamps.
const conferences = [
  {
    coin: "solana",
    day: "2027-09-08",
    zone: "America/Los_Angeles",
    title: "Solana Breakpoint opens",
    url: "https://solana.com/breakpoint",
    source: "Solana",
    detail: "Watch for network releases. Confirm rollout dates in release notes.",
  },
  {
    coin: "bitcoin",
    day: "2027-07-15",
    zone: "America/Chicago",
    title: "Bitcoin 2027 opens",
    url: "https://www.b.tc/conference",
    source: "BTC Inc",
    detail: "Check company announcements against filings and primary sources.",
  },
];
// Federal Reserve revised calendar. October is a strategy meeting with no policy announcement.
const decisions = [
  "2027-01-27",
  "2027-03-17",
  "2027-04-28",
  "2027-06-09",
  "2027-07-28",
  "2027-09-15",
  "2027-11-17",
  "2028-01-26",
];
// BLS 2027 release calendars. Keep date precision and preserve the source links.
const reports = [
  {
    label: "US CPI",
    url: "https://www.bls.gov/schedule/news_release/cpi.htm",
    days: [13, 11, 10, 13, 12, 10, 14, 11, 14, 14, 10, 10],
  },
  {
    label: "US jobs",
    url: "https://www.bls.gov/schedule/news_release/empsit.htm",
    days: [8, 5, 5, 2, 7, 4, 2, 6, 3, 8, 5, 3],
  },
];
function upcoming(day: string, zone: string, now: number) {
  const local = new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(now);
  return day > local;
}
export function calendar(coin: string | null, now: number) {
  return {
    project: conferences.filter((e) => e.coin === coin && upcoming(e.day, e.zone, now)),
    reports: reports
      .flatMap((r) => {
        const day = r.days
          .map((d, i) => new Date(Date.UTC(2027, i, d)).toISOString().slice(0, 10))
          .find((d) => upcoming(d, "America/New_York", now));
        return day ? [{ day, label: r.label, url: r.url }] : [];
      })
      .sort((a, b) => a.day.localeCompare(b.day)),
    macro: decisions.filter((day) => upcoming(day, "America/New_York", now)).slice(0, 2),
    fed: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm",
  };
}
