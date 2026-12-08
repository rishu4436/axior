"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Copy, Search, ShieldCheck, Star, X } from "lucide-react";
import type { AssetRecord } from "@axior/asset-registry";
import { ApiError, api } from "@/lib/api";
import { TRADABLE, USDC, isRwa } from "@/lib/assets";
import { fmtUsd, shortAddr } from "@/lib/format";
import { useApp } from "@/store/app";

interface Remote { id: string; name: string; symbol: string; rank: number | null; thumb: string | null; solana: { assetId: string; mint: string } | null }
type Filter = "all" | "crypto" | "rwa" | "pools";
interface Pool { poolAddress: string; name: string; dex: string; baseMint: string; baseSymbol: string | null; quoteSymbol: string | null; liquidityUsd: number | null; volume24hUsd: number | null; flags: string[]; tradable: { assetId: string } | null }
interface Jup { mint: string; symbol: string; name: string; liquidityUsd: number | null; holderCount: number | null; isVerified: boolean | null; tokenProgram: string | null; registryId: string | null }
type Row = { key: string; kind: "local"; a: AssetRecord } | { key: string; kind: "remote"; r: Remote } | { key: string; kind: "pool"; p: Pool } | { key: string; kind: "jup"; j: Jup };

function Icon({ src, label }: { src: string | null | undefined; label: string }) {
  const [bad, setBad] = useState(false);
  if (!src || bad) return <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-raised text-[9px] font-semibold text-fg-3">{label.slice(0, 3)}</span>;
  return <img src={src} alt="" width={24} height={24} className="h-6 w-6 shrink-0 rounded-full" onError={() => setBad(true)} />;
}

function matches(a: AssetRecord, q: string) {
  if (!q) return true;
  const s = q.toLowerCase();
  // Mints are case-sensitive base58: compare exactly / by prefix without lower-casing.
  if (q.length >= 6 && a.mint.startsWith(q)) return true;
  return a.symbol.toLowerCase().includes(s) || a.name.toLowerCase().includes(s) || a.id.includes(s) || (a.coingeckoId ?? "").includes(s) || (a.underlying ?? "").toLowerCase().includes(s);
}

/**
 * Searchable pair picker (spec §2.2). One combobox for base (quote is USDC, the only quote AXIOR routes today).
 * Favorites first, AXIOR's verified universe, then CoinGecko search results labeled research-only.
 * Search never widens trading eligibility; only verified registry markets open in the terminal.
 */
export function PairPicker({ asset, image }: { asset: AssetRecord; image?: string | null }) {
  const router = useRouter();
  const watch = useApp((s) => s.watchlist);
  const toggleWatch = useApp((s) => s.toggleWatch);
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<"base" | "quote">("base");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [remote, setRemote] = useState<{ q: string; rows: Remote[]; pools: Pool[]; jup?: Jup[]; state: "idle" | "loading" | "ok" | "error" | "rate"; msg?: string; note?: string }>({ q: "", rows: [], pools: [], state: "idle" });
  const [active, setActive] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  const close = () => { setOpen(false); setQ(""); setSide("base"); setActive(0); trigger.current?.focus(); };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    setOnline(navigator.onLine);
    // The market strip scrolls horizontally, so the desktop popover is fixed-positioned from the trigger instead of clipped inside it.
    const place = () => { const r = trigger.current?.getBoundingClientRect(); setPos(r && window.matchMedia("(min-width: 1024px)").matches ? { top: r.bottom + 4, left: r.left } : null); };
    place(); window.addEventListener("resize", place);
    setTimeout(() => input.current?.focus(), 0);
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); closeRef.current(); } };
    document.addEventListener("keydown", esc);
    return () => { window.removeEventListener("resize", place); document.removeEventListener("keydown", esc); };
  }, [open]);

  // Debounced, abortable CoinGecko search (2–40 chars). Stale responses are dropped.
  useEffect(() => {
    const t = q.trim();
    if (!open || t.length < 2 || t.length > 40 || side !== "base") { setRemote({ q: t, rows: [], pools: [], state: "idle" }); return; }
    const ctl = new AbortController();
    const h = setTimeout(async () => {
      setRemote({ q: t, rows: [], pools: [], state: "loading" });
      try {
        if (filter === "pools") {
          const r = await api<Pool[]>(`/api/v1/search/pools?q=${encodeURIComponent(t)}`, { signal: ctl.signal });
          if (!ctl.signal.aborted) setRemote({ q: t, rows: [], pools: r.data, state: "ok", note: r.meta.plan === "keyless" ? r.meta.notes?.[0] : undefined });
        } else {
          // CoinGecko (global identity) and Jupiter Tokens V2 (Solana metadata) in parallel; either may fail independently.
          const [cg, jp] = await Promise.allSettled([api<Remote[]>(`/api/v1/search?q=${encodeURIComponent(t)}`, { signal: ctl.signal }), filter === "rwa" ? Promise.resolve(null) : api<Jup[]>(`/api/v1/search/tokens?q=${encodeURIComponent(t)}`, { signal: ctl.signal })]);
          if (ctl.signal.aborted) return;
          if (cg.status === "rejected") throw cg.reason;
          setRemote({ q: t, rows: cg.value.data, pools: [], jup: jp.status === "fulfilled" && jp.value ? jp.value.data : [], state: "ok" });
        }
      } catch (e) {
        if (ctl.signal.aborted) return;
        const st = e instanceof ApiError ? e.status : 0;
        setRemote({ q: t, rows: [], pools: [], state: st === 429 ? "rate" : "error", msg: (e as Error).message });
      }
    }, 350);
    return () => { clearTimeout(h); ctl.abort(); };
  }, [q, open, side, filter]);

  const favSet = useMemo(() => new Set(watch), [watch]);
  const rows = useMemo<Row[]>(() => {
    const t = q.trim();
    if (filter === "pools") return remote.pools.map((p) => ({ key: `pool:${p.poolAddress}`, kind: "pool" as const, p }));
    const local = TRADABLE.filter((a) => (filter === "all" ? true : filter === "rwa" ? isRwa(a) : !isRwa(a))).filter((a) => matches(a, t));
    const ordered = [...local].sort((a, b) => Number(favSet.has(b.coingeckoId ?? "")) - Number(favSet.has(a.coingeckoId ?? "")));
    const out: Row[] = (t ? ordered : ordered).map((a) => ({ key: `solana:${a.mint}`, kind: "local", a }));
    if (t && filter !== "rwa") for (const r of remote.rows) if (!r.solana) out.push({ key: `cg:${r.id}`, kind: "remote", r });
    // Solana tokens from Jupiter not already listed as AXIOR markets (dedupe by mint, never by symbol).
    const known = new Set(local.map((a) => a.mint));
    if (t && filter !== "rwa") for (const j of (remote.jup ?? []).filter((x) => !known.has(x.mint) && !x.registryId).slice(0, 8)) out.push({ key: `jup:${j.mint}`, kind: "jup", j });
    return out;
  }, [q, filter, favSet, remote.rows, remote.pools, remote.jup]);
  const favCount = TRADABLE.filter((a) => favSet.has(a.coingeckoId ?? "")).length;
  useEffect(() => setActive(0), [q, filter]);

  const choose = (row: Row | undefined) => {
    if (!row) return;
    if (row.kind === "pool") {
      if (row.p.tradable) { close(); if (row.p.tradable.assetId !== asset.id) router.push(`/trade/${row.p.tradable.assetId}`); }
      else { close(); router.push(`/research/solana/${row.p.baseMint}`); }
      return;
    }
    // Research-only results open AXIOR's research page (no trading); external sites are linked from there.
    if (row.kind === "remote") { close(); router.push(`/research/coin/${row.r.id}`); return; }
    if (row.kind === "jup") { close(); router.push(`/research/solana/${row.j.mint}`); return; }
    close();
    if (row.a.id !== asset.id) router.push(`/trade/${row.a.id}`);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(rows.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); if (side === "base") choose(rows[active]); }
  };
  useEffect(() => { document.getElementById(`${listId}-opt-${active}`)?.scrollIntoView({ block: "nearest" }); }, [active, listId]);

  return (
    <div className="relative">
      <button ref={trigger} onClick={() => setOpen(!open)} aria-haspopup="dialog" aria-expanded={open} data-testid="pair-picker-trigger"
        className="flex items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-hover">
        {image && <img src={image} alt="" width={26} height={26} className="rounded-full" />}
        <h1 className="text-[15px] font-semibold">{asset.symbol}<span className="text-fg-3"> / USDC</span></h1>
        <ChevronDown size={14} className="text-fg-3" aria-hidden />
        <span className="sr-only">Change market</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40 bg-black/30 lg:bg-transparent" onClick={close} aria-hidden />
          <div role="dialog" aria-label="Choose market" data-testid="pair-picker" onKeyDown={onKey} style={pos ? { top: pos.top, left: pos.left } : undefined}
            className={`fixed z-50 flex flex-col bg-surface ${pos ? "max-h-[70vh] w-[460px] rounded-lg border border-line shadow-2xl" : "inset-0"}`}>
            <div className="flex items-center gap-2 border-b border-line px-3 py-2">
              <div role="tablist" aria-label="Pair side" className="flex rounded-md border border-line p-0.5 text-[12px]">
                <button role="tab" aria-selected={side === "base"} onClick={() => setSide("base")} className={`rounded px-2 py-0.5 ${side === "base" ? "bg-raised text-fg" : "text-fg-3"}`}>Base · {asset.symbol}</button>
                <button role="tab" aria-selected={side === "quote"} onClick={() => setSide("quote")} data-testid="pair-picker-quote" className={`rounded px-2 py-0.5 ${side === "quote" ? "bg-raised text-fg" : "text-fg-3"}`}>Quote · USDC</button>
              </div>
              <button onClick={close} aria-label="Close market picker" className="ml-auto rounded p-1 text-fg-3 hover:text-fg"><X size={15} /></button>
            </div>
            {side === "quote" ? (
              <div className="space-y-2 p-3 text-[12px]" data-testid="pair-picker-quote-panel">
                <div className="flex items-center gap-2 rounded-md border border-brand/50 bg-raised px-2.5 py-2"><Icon src={USDC.icon} label="USDC" /><span className="font-medium">USDC</span><span className="text-fg-3">USD Coin · Solana</span><Check size={14} className="ml-auto text-pos" /></div>
                <p className="text-fg-3">USDC is the only quote asset AXIOR routes in the terminal today. Other quotes are not offered rather than shown as fabricated pairs.</p>
              </div>
            ) : (
              <>
                <div className="border-b border-line p-2">
                  <div className="flex items-center gap-2 rounded-md border border-line bg-bg px-2 focus-within:border-brand">
                    <Search size={14} className="text-fg-3" aria-hidden />
                    <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
                      aria-activedescendant={rows[active] ? `${listId}-opt-${active}` : undefined} placeholder={filter === "pools" ? "Search pools by token, pair or pool address" : "Search name, ticker, mint or CoinGecko ID"} data-testid="pair-picker-input"
                      className="h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none" />
                  </div>
                  <div className="mt-1.5 flex gap-1 text-[11px]" role="group" aria-label="Filter">
                    {(["all", "crypto", "rwa", "pools"] as const).map((f) => <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f} className={`rounded px-2 py-0.5 ${filter === f ? "bg-raised text-fg" : "text-fg-3 hover:text-fg-2"}`}>{f === "all" ? "All" : f === "crypto" ? "Solana crypto" : f === "rwa" ? "RWA" : "Pools"}</button>)}
                  </div>
                </div>
                {!q && favCount === 0 && <p className="px-3 pt-2 text-[11px] text-fg-3" data-testid="pair-picker-nofav">No favorites yet. Star a market to pin it to the top.</p>}
                {!online && <p className="px-3 pt-2 text-[11px] text-warn">You appear to be offline: showing AXIOR&apos;s verified markets only.</p>}
                <ul id={listId} role="listbox" aria-label="Markets" className="min-h-0 flex-1 overflow-y-auto py-1" data-testid="pair-picker-list">
                  {rows.map((row, i) => {
                    const id = `${listId}-opt-${i}`;
                    if (row.kind === "local") {
                      const a = row.a; const fav = favSet.has(a.coingeckoId ?? "");
                      return (
                        <li key={row.key} id={id} role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => choose(row)} data-testid="pair-picker-option" data-asset={a.id}
                          className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[12px] ${i === active ? "bg-hover" : ""} ${a.id === asset.id ? "font-semibold" : ""}`}>
                          <button onClick={(e) => { e.stopPropagation(); if (a.coingeckoId) toggleWatch(a.coingeckoId); }} aria-pressed={fav} aria-label={fav ? `Remove ${a.symbol} from favorites` : `Add ${a.symbol} to favorites`} data-testid="pair-picker-star" className="text-fg-3 hover:text-warn">
                            <Star size={13} fill={fav ? "var(--warn)" : "none"} stroke={fav ? "var(--warn)" : "currentColor"} />
                          </button>
                          <Icon src={a.icon} label={a.symbol} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1"><span className="font-medium text-fg">{a.symbol}</span><span className="truncate text-fg-3">{a.name}</span>{a.verification === "VERIFIED" && <ShieldCheck size={11} className="shrink-0 text-pos" aria-label={`Verified mint (${a.sources.join(", ")})`} />}</span>
                            <span className="flex items-center gap-1 text-[10px] text-fg-3">Solana · <span className="num">{shortAddr(a.mint)}</span>
                              <button onClick={(e) => { e.stopPropagation(); void navigator.clipboard?.writeText(a.mint); setCopied(a.mint); setTimeout(() => setCopied(null), 1200); }} aria-label={`Copy ${a.symbol} mint address`} className="hover:text-fg">{copied === a.mint ? <Check size={10} /> : <Copy size={10} />}</button>
                              · AXIOR registry</span>
                          </span>
                          <span className={`shrink-0 rounded px-1.5 py-px text-[10px] ${isRwa(a) ? "bg-mint/15 text-mint" : "bg-brand-soft text-brand-fg"}`}>{isRwa(a) ? "RWA · tradable" : "Tradable"}</span>
                        </li>
                      );
                    }
                    if (row.kind === "pool") {
                      const p = row.p;
                      return (
                        <li key={row.key} id={id} role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => choose(row)} data-testid="pair-picker-pool" data-tradable={p.tradable ? "1" : "0"}
                          className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[12px] ${i === active ? "bg-hover" : ""}`}>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1"><span className="font-medium text-fg">{p.name}</span><span className="truncate text-fg-3">{p.dex}</span></span>
                            <span className="flex items-center gap-1 text-[10px] text-fg-3">Pool <span className="num whitespace-nowrap">{shortAddr(p.poolAddress)}</span>
                              <button onClick={(e) => { e.stopPropagation(); void navigator.clipboard?.writeText(p.poolAddress); setCopied(p.poolAddress); setTimeout(() => setCopied(null), 1200); }} aria-label={`Copy pool address ${p.name}`} className="hover:text-fg">{copied === p.poolAddress ? <Check size={10} /> : <Copy size={10} />}</button>
                              · Liq {p.liquidityUsd != null ? fmtUsd(p.liquidityUsd, { compact: true }) : "—"} · Vol 24h {p.volume24hUsd != null ? fmtUsd(p.volume24hUsd, { compact: true }) : "—"}{p.flags.length ? ` · ${p.flags.slice(0, 2).join(", ")}` : ""}</span>
                          </span>
                          {p.tradable
                            ? <span className="shrink-0 rounded bg-brand-soft px-1.5 py-px text-[10px] text-brand-fg">Open {p.baseSymbol ?? "market"}</span>
                            : <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-raised px-1.5 py-px text-[10px] text-fg-3">Research only</span>}
                        </li>
                      );
                    }
                    if (row.kind === "jup") {
                      const j = row.j;
                      return (
                        <li key={row.key} id={id} role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => choose(row)} data-testid="pair-picker-token"
                          className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[12px] ${i === active ? "bg-hover" : ""}`}>
                          <span className="w-[13px]" />
                          <Icon src={null} label={j.symbol} />
                          <span className="min-w-0 flex-1"><span className="flex items-center gap-1"><span className="font-medium text-fg">{j.symbol}</span><span className="truncate text-fg-3">{j.name}</span></span>
                            <span className="block text-[10px] text-fg-3">Solana mint <span className="num">{shortAddr(j.mint)}</span> · Liq {j.liquidityUsd != null ? fmtUsd(j.liquidityUsd, { compact: true }) : "—"}{j.tokenProgram?.startsWith("Tokenz") ? " · Token-2022" : ""} · Jupiter metadata</span></span>
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-raised px-1.5 py-px text-[10px] text-fg-3">Research only</span>
                        </li>
                      );
                    }
                    const r = row.r;
                    return (
                      <li key={row.key} id={id} role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => choose(row)} data-testid="pair-picker-research"
                        className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[12px] ${i === active ? "bg-hover" : ""}`}>
                        <span className="w-[13px]" />
                        <Icon src={r.thumb} label={r.symbol} />
                        <span className="min-w-0 flex-1"><span className="flex items-center gap-1"><span className="font-medium text-fg">{r.symbol}</span><span className="truncate text-fg-3">{r.name}</span></span>
                          <span className="block text-[10px] text-fg-3">CoinGecko ID {r.id}{r.rank ? ` · rank #${r.rank}` : ""}</span></span>
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-raised px-1.5 py-px text-[10px] text-fg-3">Research only</span>
                      </li>
                    );
                  })}
                  {filter === "pools" && q.trim().length < 2 && <li className="px-3 py-3 text-[12px] text-fg-3" data-testid="pair-picker-pool-hint">Type at least 2 characters to search Solana pools on CoinGecko.</li>}
                  {rows.length === 0 && remote.state !== "loading" && !(filter === "pools" && q.trim().length < 2) && <li className="px-3 py-3 text-[12px] text-fg-3" data-testid="pair-picker-empty">No market matches “{q}”.</li>}
                </ul>
                <p className="border-t border-line px-3 py-1.5 text-[10px] text-fg-3" role="status" aria-live="polite" data-testid="pair-picker-status">
                  {remote.state === "loading" ? "Searching CoinGecko…" : remote.state === "rate" ? "CoinGecko search is rate-limited; showing AXIOR markets only." : remote.state === "error" ? `CoinGecko search unavailable (${remote.msg}); showing AXIOR markets only.` : remote.state === "ok" && filter === "pools" ? (remote.note ?? `CoinGecko onchain: ${remote.pools.length} pool(s). Pools open the terminal only when the base token is a verified AXIOR market; AXIOR still routes via Jupiter, not this pool.`) : remote.state === "ok" ? `CoinGecko search: ${remote.rows.filter((r) => !r.solana).length} research-only result(s)${remote.jup?.length ? ` · Jupiter: ${rows.filter((x) => x.kind === "jup").length} Solana token(s)` : ""}. Only verified AXIOR markets are tradable.` : "↑↓ to move · Enter to open · Esc to close"}
                </p>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
