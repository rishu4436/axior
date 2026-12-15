import { issuers, projects, type CatalystFeed } from "../../lib/catalysts";
import type { Development } from "../../lib/move-evidence";

const announcements = new Map([
  ["arbitrum", { name: "Arbitrum Foundation", url: "https://blog.arbitrum.foundation/rss/" }],
  ["ethereum", { name: "Ethereum Foundation", url: "https://blog.ethereum.org/en/feed.xml" }],
  ["sui", { name: "Sui", url: "https://www.sui.io/blog/rss.xml" }],
]);

function clean(s: string) {
  return s
    .trim()
    .replace(/^<!\[CDATA\[|\]\]>$/g, "")
    .replace(/&amp;|&#0*38;/g, "&")
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}
function trusted(link: string, origin: string) {
  try {
    const u = new URL(link);
    if (u.protocol === "http:") u.protocol = "https:";
    return u.origin === origin && !u.username && !u.password && u.pathname !== "/" ? u.href : null;
  } catch {
    return null;
  }
}
export function issuerItems(xml: string, name: string, origin: string): Development[] {
  if (!/<(?:rss|feed)\b/.test(xml)) throw Error("Unexpected issuer feed");
  return xml
    .split(/<(?:item|entry)>/)
    .slice(1, 31)
    .flatMap((part) => {
      const text = part.split(/<\/(?:item|entry)>/)[0]!;
      const title = clean(text.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "");
      const href = text.match(/<link>([^<]+)<\/link>/)?.[1] ?? text.match(/<link href="([^"]+)"/)?.[1];
      const url = trusted(clean(href ?? ""), origin);
      const posted = clean(text.match(/<(pubDate|published)>([\s\S]*?)<\/\1>/)?.[2] ?? "");
      const time = Date.parse(posted || clean(text.match(/<updated>([\s\S]*?)<\/updated>/)?.[1] ?? ""));
      // Some blogs assign midnight UTC to every publication. Never infer intraday timing from it.
      const dateOnly = !/\d\d:\d\d/.test(posted) || time % 86400000 === 0;
      return title && url && Number.isFinite(time)
        ? [{ time, title: title.slice(0, 240), source: name + " newsroom" + (posted ? "" : " · updated"), url, dateOnly }]
        : [];
    });
}
export function projectItems(payload: unknown, repo: string): Development[] {
  if (!Array.isArray(payload)) throw Error("Unexpected release feed");
  return payload.flatMap((r) => {
    if (
      !r ||
      r.draft !== false ||
      r.prerelease !== false ||
      typeof r.tag_name !== "string" ||
      typeof r.published_at !== "string"
    )
      return [];
    const url = trusted(r.html_url, "https://github.com");
    const time = Date.parse(r.published_at);
    if (
      !url?.toLowerCase().startsWith("https://github.com/" + repo.toLowerCase() + "/releases/tag/") ||
      !Number.isFinite(time)
    )
      return [];
    const name = /(?:testnet|devnet)/i.test(r.tag_name) ? "Test network release" : "Software release";
    return [{ url, time, source: repo, title: name + " · " + r.tag_name.slice(0, 96) }];
  });
}

export function supplyWindow(payload: unknown, now: number) {
  if (!Array.isArray(payload)) throw Error("Unexpected supply schedule");
  const d = new Date(now);
  const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  const amount = (date: Date) => {
    const values = payload.filter((r) => r?.month === date.getUTCMonth() + 1 && r.year === date.getUTCFullYear());
    const n = values[0]?.circulatingSupplyValue;
    return values.length === 1 && Number.isFinite(n) && n > 0 ? n : null;
  };
  const before = amount(d),
    after = amount(next);
  if (!before || !after || after <= before) return;
  return { month: next.toISOString().slice(0, 7), amount: after, delta: after - before };
}

// Never fetch a link supplied by a news item or a request parameter.
async function get(url: string) {
  const r = await fetch(url, {
    headers: { "User-Agent": "Axior research https://github.com/rishu4436/axior" },
    signal: AbortSignal.timeout(5000),
    redirect: "error",
    next: { revalidate: 900 },
  });
  if (!r.ok) throw Error("Source unavailable");
  return r;
}
export async function catalysts(coin: string): Promise<CatalystFeed> {
  const now = Date.now();
  const issuer = issuers.get(coin);
  const repo = projects.get(coin);
  const feed: CatalystFeed = { updates: [], checkedAt: now, unavailable: [] };
  const jobs: Promise<void>[] = [];
  if (repo)
    jobs.push(
      get("https://api.github.com/repos/" + repo + "/releases?per_page=6")
        .then((r) => r.json())
        .then((raw) => {
          feed.updates.push(...projectItems(raw, repo));
        })
        .catch(() => {
          feed.unavailable.push("Project releases");
        }),
    );
  const blog = announcements.get(coin);
  if (blog)
    jobs.push(
      get(blog.url)
        .then((r) => r.text())
        .then((xml) => {
          feed.updates.push(...issuerItems(xml, blog.name, new URL(blog.url).origin));
        })
        .catch(() => {
          feed.unavailable.push("Project announcements");
        }),
    );
  if (issuer?.feed) {
    const url = issuer.feed;
    jobs.push(
      get(url)
        .then((r) => r.text())
        .then((xml) => {
          const items = issuerItems(xml, issuer.name, new URL(url).origin);
          feed.updates.push(...items);
          for (const item of items) {
            if (
              item.time > now ||
              !/to report|sets conference call|announces date|will (publish|release)/i.test(item.title) ||
              !/earnings|financial results|quarter results/i.test(item.title)
            )
              continue;
            const match = item.title.match(
              /\bon ((?:Jan(?:uary)?|Feb(?:ruary)?|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4})\b/i,
            );
            if (!match) continue;
            const when = Date.parse(match[1] + " 00:00:00 UTC");
            if (!Number.isFinite(when) || when + 86400000 < now || when < item.time || when - item.time > 120 * 86400000)
              continue;
            feed.earnings = { day: new Date(when).toISOString().slice(0, 10), url: item.url };
            break;
          }
        })
        .catch(() => {
          feed.unavailable.push("Issuer announcements");
        }),
    );
  }
  if (coin === "sui")
    jobs.push(
      get("https://sui-circulation.suiexplorer.com/api/sui_circulation")
        .then((r) => r.json())
        .then((raw) => {
          feed.supply = supplyWindow(raw, now);
        })
        .catch(() => {
          feed.unavailable.push("Supply schedule");
        }),
    );
  await Promise.all(jobs);
  feed.updates = feed.updates
    .filter((x) => x.time <= now && x.time >= now - 90 * 86400000)
    .sort((a, b) => b.time - a.time)
    .filter((x, i, items) => items.findIndex((y) => y.url === x.url) === i)
    .slice(0, 12);
  return feed;
}
