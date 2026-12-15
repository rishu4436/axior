"use client";
import { useQuery } from "@tanstack/react-query";
import type { PriceMap } from "@/lib/types";
import { ArrowUpRight, CalendarDays, Newspaper, RefreshCw, ScanLine } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { TrackRecord } from "./TrackRecord";
import { syncRecord } from "./record-store";
import type { BgEvent } from "@axior/intelligence/babygecko";
import { api } from "@/lib/api";
import { fmtPct, fmtUsd } from "@/lib/format";
import { useNow, TRADABLE_PRICES_KEY } from "@/lib/hooks";
import { calendar, watchFor, type MarketContext } from "@/lib/market-context";
import { interpret, type MarketRead } from "./market-read";
import { Price, priceParts } from "./format";
import { catalystQuery, contextQuery, when, type currentChart } from "./data";
import { issuers, verifiedDates } from "@/lib/catalysts";
import { MoveEvidence } from "./MoveEvidence";
import { assessPlan } from "./trade-plan";

const date = (day: string) =>
  new Date(day + "T12:00:00Z").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
const label = "text-[10px] font-semibold uppercase tracking-wider text-fg-3";
const sourceLink = "inline-flex items-center gap-0.5 text-[11px] text-brand-fg hover:underline";
const frame = "space-y-2 rounded-lg border border-line p-3";
const price = (n: number) => priceParts(n, 6).plain;

export function Calendar({ coin, extra = [], now }: { coin: string | null; extra?: BgEvent[]; now: number }) {
  const { project, macro, reports, fed } = calendar(coin, now);
  const query = useQuery(catalystQuery(coin));
  const feed = query.data?.data;
  const dates = verifiedDates(coin, now, feed);
  const issuer = issuers.get(coin ?? "");
  const scheduled = extra.filter(
    (e) => e.verified && Date.parse(e.at) > now && e.source.url?.startsWith("https://solscan.io/token/"),
  );
  return (
    <section className={frame} data-section="events">
      <h3 className="flex items-center gap-2 font-semibold text-fg">
        <CalendarDays size={14} className="text-brand-fg" />
        Upcoming events
      </h3>
      {dates.map((e) => (
        <div key={e.date + e.title} data-testid="verified-date">
          <p className="font-medium text-fg">{e.title}</p>
          <p>{e.detail}</p>
          <a href={e.url} className={sourceLink} target="_blank" rel="noreferrer">
            {e.date.length === 7
              ? new Date(e.date + "-01T00:00:00Z").toLocaleDateString("en-GB", {
                  month: "long",
                  year: "numeric",
                  timeZone: "UTC",
                })
              : date(e.date)}{" "}
            · {e.source} ↗
          </a>
          {e.link2 && (
            <a href={e.link2} className={sourceLink + " ml-2"} target="_blank" rel="noreferrer">
              Foundation update ↗
            </a>
          )}
        </div>
      ))}
      {issuer && !dates.length && (
        <div>
          <p>Next {issuer.name} earnings date unconfirmed.</p>
          {!issuer.upcoming && Date.parse(issuer.day) <= now && (
            <a href={issuer.url} className={sourceLink} target="_blank" rel="noreferrer">
              {date(issuer.day)} · Previous earnings release ↗
            </a>
          )}
        </div>
      )}
      {scheduled.map((e) => (
        <div key={e.id}>
          <b>{e.title}</b>
          <p>{e.detail}</p>
          <a href={e.source.url} target="_blank" rel="noreferrer" className={sourceLink}>
            {when(e.at)} · Solana mint <ArrowUpRight size={11} />
          </a>
        </div>
      ))}
      {project.map((e) => (
        <div key={e.day}>
          <p className="font-medium text-fg">{e.title}</p>
          <p>{e.detail}</p>
          <a href={e.url} target="_blank" rel="noreferrer" className={sourceLink}>
            {date(e.day)} · {e.source} <ArrowUpRight size={11} />
          </a>
        </div>
      ))}
      {!issuer && !dates.length && !project.length && !scheduled.length && !query.isLoading && (
        <p className="text-fg-3">No asset dates in the reviewed calendar. Unlock and earnings coverage is incomplete.</p>
      )}
      {query.isLoading && <p>Checking primary sources…</p>}
      {query.isError && <p className="text-warn">Couldn’t refresh primary sources.</p>}
      {feed?.unavailable.map((name) => (
        <p key={name} className="text-warn">
          {name} unavailable.
        </p>
      ))}
      {!!feed?.updates.length && (
        <div className="space-y-2 border-t border-line pt-2" data-testid="primary-updates">
          <p className={label}>{issuer ? "Issuer announcements" : "Project announcements & releases"}</p>
          {feed.updates.slice(0, 3).map((item) => (
            <div key={item.url}>
              <a href={item.url} className="font-medium text-fg hover:text-brand-fg" target="_blank" rel="noreferrer">
                {item.title} ↗
              </a>
              <p className="text-[10px] text-fg-3">
                {item.source} · {item.dateOnly ? date(new Date(item.time).toISOString().slice(0, 10)) : when(item.time)}
              </p>
            </div>
          ))}
          {!issuer && (
            <p>
              Check release notes for adoption and activation dates. Publication alone does not confirm a network upgrade.
            </p>
          )}
        </div>
      )}
      {!!reports.length && (
        <div className="border-t border-line pt-2">
          <p className={label}>Market-wide · US releases</p>
          {reports.map((r) => (
            <a
              key={r.label}
              className="flex items-center justify-between text-brand-fg hover:underline"
              href={r.url}
              target="_blank"
              rel="noreferrer"
            >
              {r.label} · BLS <span>{date(r.day)} ↗</span>
            </a>
          ))}
          <p>Compare inflation and jobs data with expectations. Watch for changes in rate expectations.</p>
        </div>
      )}
      {!!macro.length && (
        <div className="border-t border-line pt-2">
          <p className={label}>Market-wide · tentative</p>
          <p className="font-medium text-fg">US rate decisions · {macro.map(date).join(" / ")}</p>
          <p>Watch Treasury yields and BTC volatility after the policy statement.</p>
          <a href={fed} target="_blank" rel="noreferrer" className={sourceLink}>
            Federal Reserve · US dates <ArrowUpRight size={11} />
          </a>
        </div>
      )}
    </section>
  );
}

function Scenarios({ read, now, actions }: { read: MarketRead; now: number; actions?: ReactNode }) {
  const { title, why, levels, trend } = interpret(read, now);
  const support = levels?.supports[0],
    resistance = levels?.resistances[0];
  const upper = levels?.breakout?.trigger,
    lower = levels?.invalidation?.trigger;
  return (
    <section className="overflow-hidden rounded-lg border border-brand/30" data-section="verdict">
      <div className="space-y-2 bg-brand-soft p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-brand-fg">
            <ScanLine size={14} />
            Market read
          </span>
          <span className="text-[10px] text-fg-2">
            {read.source} · {read.interval}
          </span>
        </div>
        <h3 className="text-[17px] font-semibold leading-tight tracking-tight text-fg">{title}</h3>
        <p>{why}</p>
        {levels && (
          <dl className="grid grid-cols-3 gap-1 border-t border-brand/20 pt-2">
            {[
              [read.interval + " close", price(levels.close)],
              ["RSI 14", read.rsi?.toFixed(1) ?? "—"],
              read.volume == null ? ["SMA 20", trend ?? "—"] : ["Vol / 30D", read.volume.toFixed(2) + "×"],
            ].map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className={label}>{k}</dt>
                <dd className="num break-all font-medium text-fg">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      {levels && (
        <div className="space-y-2.5 p-3" data-testid="brief-scenarios">
          {(
            [
              ["Resistance", resistance, "text-neg"],
              ["Support", support, "text-pos"],
            ] as const
          ).map(([name, z, tone]) => (
            <div key={name} className="flex items-start justify-between gap-1">
              <span className={tone}>{name}</span>
              <div className="min-w-0 text-right">
                {z ? (
                  <>
                    <p className="num font-medium text-fg">
                      <Price x={z.low} sig={6} /> – <Price x={z.high} sig={6} />
                    </p>
                    <p className="text-[10px] text-fg-3">
                      {z.touches} {z.touches === 1 ? "test" : "tests"} ·{" "}
                      {z.inZone ? "inside zone" : fmtPct(z.distancePct) + " from close"}
                      {z.state === "PROVISIONAL" ? " · provisional" : ""}
                    </p>
                  </>
                ) : (
                  "Unconfirmed"
                )}
              </div>
            </div>
          ))}
          <div className="space-y-1 border-t border-line pt-2">
            <h4 className={label}>What to watch</h4>
            {upper != null && upper > 0 && (
              <p>
                <b className="text-pos">Upside</b> · Watch for a {read.interval} close above {price(upper)}, then a retest
                that holds.
              </p>
            )}
            {lower != null && lower > 0 && (
              <p>
                <b className="text-neg">Downside</b> · A {read.interval} close below {price(lower)} would weaken the support
                case.
              </p>
            )}
            {support && resistance && (
              <p>
                <b className="text-fg">Range</b> · A move outside a zone that closes back inside can signal a failed break.
              </p>
            )}
          </div>
          <p className="text-[10px] text-fg-3">
            {levels.lookbackBars} bars · Last close {when(levels.to)}
          </p>
          {actions}
        </div>
      )}
    </section>
  );
}

function MarketComparison({ context, coin, now }: { context: MarketContext; coin: string; now: number }) {
  const prices = useQuery({
    queryKey: TRADABLE_PRICES_KEY,
    queryFn: () => api<PriceMap>("/api/v1/prices?ids=" + TRADABLE_PRICES_KEY[1]),
    enabled: false,
  });
  const cached = Object.entries(prices.data?.data ?? {}).flatMap(([id, p]) =>
    p.lastUpdatedAt && p.usd != null
      ? [{ id, price: p.usd, change: p.change24h, at: new Date(p.lastUpdatedAt).toISOString(), cap: null, volume: null }]
      : [],
  );
  const rows = [...context.market, ...cached].filter(
    (r) => r.at && Date.parse(r.at) <= now + 30000 && now - Date.parse(r.at) < 15 * 60000,
  );
  const asset = rows.find((r) => r.id === coin);
  const benchmark = coin === "bitcoin" ? "ethereum" : "bitcoin";
  const base = rows.find((r) => r.id === benchmark);
  if (!asset) return <p className="text-fg-3">Fresh global quote unavailable.</p>;
  const delta =
    asset.change != null && base?.change != null && Math.abs(Date.parse(asset.at!) - Date.parse(base.at!)) < 300000
      ? asset.change - base.change
      : null;
  return (
    <section className={frame} data-section="market">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h3 className="font-semibold text-fg">Global spot · 24h</h3>
        <p className="num font-medium text-fg">
          {asset.price != null && <Price x={asset.price} sig={6} />}{" "}
          <span className={asset.change == null ? "" : asset.change >= 0 ? "text-pos" : "text-neg"}>
            {fmtPct(asset.change)}
          </span>
        </p>
      </div>
      {(asset.cap != null || asset.volume != null) && (
        <p>
          Market cap {fmtUsd(asset.cap, { compact: true })} · Volume {fmtUsd(asset.volume, { compact: true })}
        </p>
      )}
      <p>
        {delta == null
          ? "No aligned benchmark quote."
          : "Relative to " +
            (benchmark === "bitcoin" ? "BTC" : "ETH") +
            " (" +
            fmtPct(base?.change) +
            ") · " +
            (delta > 0 ? "+" : "") +
            delta.toFixed(2) +
            " percentage points"}
      </p>
      <a
        className={sourceLink}
        target="_blank"
        rel="noreferrer"
        href={"https://www.coingecko.com/en/coins/" + encodeURIComponent(coin)}
      >
        CoinGecko · {when(asset.at)} <ArrowUpRight size={11} />
      </a>
    </section>
  );
}

export function ProBrief({
  coin,
  read,
  chart,
  extra,
  actions,
  children,
  refresh,
  busy,
}: {
  chart?: ReturnType<typeof currentChart>;
  coin: string | null;
  read?: MarketRead;
  extra?: BgEvent[];
  actions?: ReactNode;
  children?: ReactNode;
  refresh: () => void;
  busy?: boolean;
}) {
  const clock = useNow(15000);
  const now = Math.max(clock, Date.now());
  const setup = chart?.preview && !read?.stable ? assessPlan({ ...chart.preview, now }) : null;
  useEffect(() => {
    if (chart?.preview && setup?.state === "ready") syncRecord(chart.preview, setup);
  }, [chart, setup]);
  const q = useQuery(contextQuery(coin));
  const catalysts = useQuery(catalystQuery(coin));
  const data = q.data?.data;
  const stories = data?.news?.filter((x) => x.time <= now + 30000 && now - x.time <= 7 * 86400000);
  return (
    <div className="space-y-3 text-[12px] leading-relaxed text-fg-2 [overflow-wrap:anywhere]" data-testid="pro-brief">
      <div className="flex items-center justify-between">
        <h2 className={label}>Trader intelligence</h2>
        <button
          type="button"
          disabled={busy || q.isFetching}
          className="flex items-center gap-1 rounded px-1 text-[11px] text-brand-fg hover:bg-hover disabled:text-fg-3"
          onClick={() => {
            refresh();
            if (coin) void q.refetch();
            if (catalysts.isEnabled) void catalysts.refetch();
          }}
        >
          <RefreshCw size={11} className={busy || q.isFetching ? "animate-spin" : ""} />
          {busy || q.isFetching ? "Updating" : "Refresh"}
        </button>
      </div>
      {setup && chart && (
        <section className="rounded-lg border border-line bg-raised px-3 py-2" data-section="setup">
          <p className={label}>
            Chart · {chart.timeframe} ·{" "}
            {chart.preview?.data?.pool?.name ?? (chart.endpoint.startsWith("/coins/") ? "Global" : "Solana pool")}
          </p>
          <p className={"font-semibold " + (setup.state === "ready" ? "text-pos" : "text-warn")}>{setup.headline}</p>
          <p>{setup.next}</p>
          {!!setup.checks.length && (
            <details className="mt-1">
              <summary className="cursor-pointer text-brand-fg">
                {setup.checks.filter((c) => c.pass).length}/{setup.checks.length} setup checks passed
              </summary>
              {setup.checks.map((c) => (
                <p key={c.label}>
                  <span className={c.pass ? "text-pos" : "text-warn"}>{c.label} · </span>
                  {c.text}
                </p>
              ))}
              {setup.why.map((w) => (
                <p key={w.label}>
                  {w.label} {w.value} · {w.reason}
                </p>
              ))}
              <p className="text-fg-3">Chart simulation only. Changing the chart can change this read.</p>
            </details>
          )}
        </section>
      )}
      {chart?.preview && !read?.stable && <TrackRecord preview={chart.preview} now={now} />}
      {read && (
        <div data-testid="babygecko-brief">
          <Scenarios read={read} now={now} actions={actions} />
        </div>
      )}
      {data && coin && <MarketComparison coin={coin} context={data} now={now} />}
      <MoveEvidence
        chart={chart}
        read={read}
        now={now}
        stories={[...(stories ?? []), ...(catalysts.data?.data.updates ?? [])]}
        loading={q.isLoading || catalysts.isLoading}
      />
      <section className={frame} data-section="headlines">
        <h3 className="flex items-center gap-2 font-semibold text-fg">
          <Newspaper size={14} className="text-brand-fg" />
          News &amp; impact
        </h3>
        {!coin ? (
          <p>No verified CoinGecko ID for this mint. News matching is disabled.</p>
        ) : q.isLoading ? (
          <p>Checking publishers…</p>
        ) : !stories ? (
          <p>CoinGecko news unavailable. Coverage depends on API access.</p>
        ) : !stories.length ? (
          <p>No matching stories from reviewed publishers in the past seven days.</p>
        ) : (
          stories.slice(0, 3).map((item) => (
            <article key={item.url} className="space-y-1 border-t border-line pt-2">
              <a href={item.url} target="_blank" rel="noreferrer" className="block font-medium text-fg hover:text-brand-fg">
                {item.title} <ArrowUpRight size={11} className="inline" />
              </a>
              <p className="text-[10px] text-fg-3">
                {item.source} · {when(item.time)}
              </p>
              <p>
                <span className="text-brand-fg">Watch</span> · {watchFor(item.title)}
              </p>
            </article>
          ))
        )}
        {data?.newsAt && (
          <p className="text-[10px] text-fg-3">
            {data.via} tags · Publisher domains checked {when(data.newsAt)}. Claims are unconfirmed.
          </p>
        )}
      </section>
      <Calendar coin={coin} extra={extra} now={now} />
      {children}
    </div>
  );
}
