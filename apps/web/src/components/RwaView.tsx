"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Clock, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";
import type { RwaRow } from "@/lib/types";
import { changeClass, fmtPct, fmtUsd, shortAddr } from "@/lib/format";
import { tradable } from "@/lib/assets";
import { useHydrated, useNow } from "@/lib/hooks";
import { Badge, ErrorNote, Panel, Segmented, SourceTag, Sparkline, StatusBadge } from "@/components/ui";
import { AxiorLoader } from "@/components/Brand";
import { RwaInstrumentIntel, useRwaIntel } from "@/components/RwaIntel";

/** US equity regular session (09:30–16:00 America/New_York, Mon–Fri). Exchange holidays are NOT modeled. */
function usSession(now: number) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(now));
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const wd = g("weekday");
  const mins = Number(g("hour")) * 60 + Number(g("minute"));
  const weekday = !["Sat", "Sun"].includes(wd);
  if (weekday && mins >= 570 && mins < 960) return { open: true, label: "US regular session open" };
  if (weekday && mins >= 240 && mins < 570) return { open: false, label: "US pre-market" };
  if (weekday && mins >= 960 && mins < 1200) return { open: false, label: "US after-hours" };
  return { open: false, label: "US market closed" };
}

export function RwaView() {
  const [type, setType] = useState<"all" | "stock" | "etf" | "commodity">("all");
  const [sel, setSel] = useState<string | null>(null);
  const now = useNow(30_000);
  const q = useQuery({ queryKey: ["rwa", type], queryFn: () => api<RwaRow[]>(`/api/v1/rwa${type === "all" ? "" : `?asset_type=${type}`}`), refetchInterval: 120_000 });
  const rows = useMemo(() => [...(q.data?.data ?? [])].sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0)), [q.data]);
  const selected = rows.find((r) => r.id === sel) ?? rows.find((r) => r.solanaInstruments.length > 0) ?? rows[0];
  // The page is prerendered at build time: compute the session only after hydration so server and client HTML match.
  const hydrated = useHydrated();
  const session = hydrated ? usSession(now) : { open: false, label: "US session…" };
  const onSolana = rows.filter((r) => r.solanaInstruments.length).length;
  const intel = useRwaIntel();
  const intelBy = new Map((intel.data?.data.assets ?? []).map((a) => [a.assetId, a]));

  return (
    <div className="grid h-full min-h-0 gap-3 p-3 lg:grid-cols-[1fr_360px] lg:p-4">
      <div className="flex min-h-0 flex-col">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-[16px] font-semibold">Real-world assets</h1>
            <p className="text-[12px] text-fg-3">Tokenized equities, ETFs and commodities. {onSolana} of {rows.length} listed here have a verified Solana instrument in the AXIOR registry.</p>
          </div>
          <div className="flex items-center gap-2">
            <span className={`inline-flex items-center gap-1 text-[11px] ${session.open ? "text-pos" : "text-fg-3"}`} title="Holidays are not modeled"><Clock size={12} />{session.label}</span>
            <Segmented label="Asset type" value={type} onChange={setType} options={[{ value: "all", label: "All" }, { value: "stock", label: "Stocks" }, { value: "etf", label: "ETFs" }, { value: "commodity", label: "Commodities" }]} />
          </div>
        </div>
        <Panel className="flex min-h-0 flex-1 flex-col" title="Tokenized markets" actions={<SourceTag source={q.data?.meta.source} fetchedAt={q.data?.meta.fetchedAt} cacheStatus={q.data?.meta.cacheStatus} />}>
          <p className="border-b border-line bg-raised px-3 py-1.5 text-[11px] text-fg-3">Prices are CoinGecko&apos;s tokenized-market aggregate across issuers and chains, not the underlying exchange price.</p>
          <div className="min-h-0 flex-1 overflow-auto">
            {q.isLoading ? <div className="flex justify-center py-16"><AxiorLoader variant="lockup" size={48} /></div> : q.error ? <ErrorNote error={q.error} /> : (
              <table className="w-full min-w-[720px] text-[12px]" data-testid="rwa-table">
                <thead className="sticky top-0 bg-surface text-fg-3"><tr className="border-b border-line"><th className="px-3 py-2 text-left font-medium">Asset</th><th className="px-3 py-2 text-right font-medium">Tokenized price</th><th className="px-3 py-2 text-right font-medium">24h</th><th className="hidden px-3 py-2 text-right font-medium md:table-cell">Volume 24h</th><th className="px-3 py-2 text-right font-medium">Tokenized mcap</th><th className="hidden px-3 py-2 text-right font-medium md:table-cell">7d</th><th className="px-3 py-2 text-left font-medium">Solana</th><th className="px-3 py-2 text-left font-medium">Collateral</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} onClick={() => setSel(r.id)} aria-selected={selected?.id === r.id} className={`cursor-pointer border-b border-line/70 hover:bg-hover ${selected?.id === r.id ? "bg-raised" : ""}`}>
                      <td className="px-3 py-2"><div className="flex items-center gap-2">{r.image ? <img src={r.image} alt="" width={20} height={20} className="rounded-full" loading="lazy" /> : null}<div><div className="font-medium">{r.name}</div><div className="text-[11px] capitalize text-fg-3">{r.symbol} · {r.assetType}</div></div></div></td>
                      <td className="num px-3 py-2 text-right">{fmtUsd(r.price)}</td>
                      <td className={`num px-3 py-2 text-right ${changeClass(r.change24h)}`}>{fmtPct(r.change24h)}</td>
                      <td className="num hidden px-3 py-2 text-right md:table-cell">{fmtUsd(r.volume24h, { compact: true })}</td>
                      <td className="num px-3 py-2 text-right">{fmtUsd(r.marketCap, { compact: true })}</td>
                      <td className="hidden px-3 py-2 text-right md:table-cell"><Sparkline data={r.sparkline} width={72} height={22} /></td>
                      <td className="px-3 py-2">{r.solanaInstruments.length ? <div className="flex gap-1">{r.solanaInstruments.map((i) => <Badge key={i.assetId} tone="brand">{i.symbol}</Badge>)}</div> : <span className="text-[11px] text-fg-3">—</span>}</td>
                      <td className="px-3 py-2 text-[11px]">{(() => { const c = r.solanaInstruments.flatMap((i) => intelBy.get(i.assetId)?.collateral ?? []); if (!r.solanaInstruments.length) return <span className="text-fg-3">—</span>; if (!intel.data) return <span className="text-fg-3">…</span>; if (!c.length) return <span className="text-fg-3">Not accepted</span>; const best = Math.max(...c.map((x) => x.maxLtv)); return <span className="text-mint" title={[...new Set(c.map((x) => (x.venue === "kamino" ? "Kamino" : "Jupiter Lend")))].join(", ")}>Up to {Math.round(best * 100)}% LTV · {c.length} mkts</span>; })()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Panel>
      </div>
      <Panel title={selected ? selected.name : "Details"} className="h-fit">
        {selected ? (
          <div className="space-y-3 p-3 text-[12px]">
            <div className="flex items-baseline justify-between"><span className="num text-[20px] font-semibold">{fmtUsd(selected.price)}</span><span className={`num ${changeClass(selected.change24h)}`}>{fmtPct(selected.change24h)} 24h</span></div>
            {selected.solanaInstruments.length === 0 && (
              <div className="rounded-md bg-bg p-2.5">
                <div className="flex justify-between py-0.5"><span className="text-fg-3">Premium / discount</span><StatusBadge status="BLOCKED_EXTERNAL_DEPENDENCY" /></div>
                <p className="mt-1 text-[11px] text-fg-3">No verified Solana instrument, so there is no token price to compare. The tokenized aggregate is not the stock price.</p>
              </div>
            )}
            {selected.solanaInstruments.length === 0 ? <p className="text-fg-3">No Solana instrument for this asset is verified in the AXIOR registry, so it is discovery-only.</p> : selected.solanaInstruments.map((i) => {
              const a = tradable(i.assetId);
              return (
                <div key={i.assetId} className="space-y-1 rounded-md border border-line p-2.5">
                  <div className="flex items-center justify-between"><span className="font-medium">{i.symbol} on Solana</span><span className="inline-flex items-center gap-1 text-[11px] text-pos"><ShieldCheck size={12} />Verified mint</span></div>
                  <div className="flex justify-between"><span className="text-fg-3">Mint</span><span className="num" title={i.mint}>{shortAddr(i.mint, 6)}</span></div>
                  <div className="flex justify-between"><span className="text-fg-3">Issuer</span><span>{i.issuerId ?? "—"}</span></div>
                  <div className="flex justify-between"><span className="text-fg-3">Underlying</span><span>{i.underlying ?? "—"}</span></div>
                  <div className="flex justify-between"><span className="text-fg-3">Token program</span><span>{a?.tokenProgram.startsWith("Tokenz") ? "Token-2022" : "SPL Token"}</span></div>
                  {a?.transferRestrictions && <p className="rounded bg-warn-soft p-2 text-[11px] text-warn">{a.transferRestrictions}</p>}
                  <RwaInstrumentIntel intel={intelBy.get(i.assetId)} loading={intel.isLoading} />
                  <p className="text-[11px] text-fg-3">On-chain trading is continuous; the tokenized price can diverge from the underlying outside {session.open ? "" : "(now) "}US market hours.</p>
                  <Link href={`/trade/${i.assetId}`} className="mt-1 block rounded-md bg-brand py-2 text-center text-[12px] font-semibold text-white hover:brightness-110">Trade {i.symbol}</Link>
                  <Link href={`/intelligence/asset/${i.assetId}`} className="block text-center text-[11px] text-brand-fg hover:underline">Research {i.symbol}: venues, holders, token security →</Link>
                </div>
              );
            })}
          </div>
        ) : null}
      </Panel>
    </div>
  );
}
