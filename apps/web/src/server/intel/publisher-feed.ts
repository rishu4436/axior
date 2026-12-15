import { sourcedNews } from "../../lib/market-context";

// Only map editorial categories we can associate unambiguously with a CoinGecko ID.
// Do not guess from a ticker or from untrusted text inside the article.
const categories = new Map([
  ["bitcoin", "Bitcoin News"],
  ["ethereum", "Ethereum News"],
  ["solana", "Solana News"],
  ["tether", "Tether"],
  ["usd-coin", "USDC"],
  ["ripple", "XRP"],
  ["dogecoin", "Dogecoin"],
  ["bonk", "Bonk"],
  ["cardano", "Cardano"],
  ["chainlink", "Chainlink"],
]);

export function deskStories(xml: string, coin: string, now: number) {
  const category = categories.get(coin);
  if (!category || !xml.includes("<rss ") || !xml.includes("</rss>") || !xml.includes("<item>")) return null;
  const entries = xml
    .split("<item>")
    .slice(1, 51)
    .flatMap((segment) => {
      const item = segment.split("</item>")[0]!;
      const tags = Array.from(item.matchAll(/<category(?: [^>]*)?>([^<]*|<!\[CDATA\[.*?\]\]>)<\/category>/g), (m) => m[1]);
      if (!tags.includes(category) && !tags.includes("<![CDATA[" + category + "]]>")) return [];
      const title = item.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>/)?.[1];
      const url = item.match(/<link>(https:\/\/www\.coindesk\.com\/[^<]+)<\/link>/)?.[1];
      const posted_at = item.match(/<pubDate>([^<]+)<\/pubDate>/)?.[1];
      return title && url && posted_at ? [{ title, url, posted_at, related_coin_ids: [coin] }] : [];
    });
  return sourcedNews(entries, coin, now);
}

export async function publisherFallback(coin: string) {
  if (!categories.has(coin)) return null;
  const res = await fetch("https://www.coindesk.com/arc/outboundfeeds/rss/", {
    redirect: "error",
    signal: AbortSignal.timeout(4000),
    next: { revalidate: 300 },
  });
  if (!res.ok) return null;
  return deskStories(await res.text(), coin, Date.now());
}
