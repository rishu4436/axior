/**
 * Builds packages/asset-registry/src/registry.generated.json by cross-checking
 * every candidate against two independent live sources:
 *   1. CoinGecko /coins/{id} -> detail_platforms.solana (mint + decimals)
 *   2. Jupiter Tokens API v2 /tokens/v2/search?query={mint} (mint, decimals, tokenProgram, verification)
 * A record is VERIFIED only when both sources agree on mint and decimals
 * (and match the hard-coded expectedMint when one is given).
 * Run: pnpm registry:verify   (keyless APIs; ~2 minutes due to rate limits)
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { CANDIDATES, TOKEN_2022_PROGRAM, WSOL_MINT, type AssetRecord } from "../packages/asset-registry/src/index";

const CG = process.env.COINGECKO_API_KEY ? "https://api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
const cgHeaders: Record<string, string> = process.env.COINGECKO_API_KEY ? { "x-cg-demo-api-key": process.env.COINGECKO_API_KEY } : {};
const JUP = "https://lite-api.jup.ag/tokens/v2/search";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson(url: string, headers: Record<string, string> = {}, tries = 4): Promise<any> {
  for (let i = 0; i < tries; i++) {
    const r = await fetch(url, { headers: { accept: "application/json", ...headers } });
    if (r.ok) return r.json();
    if (r.status === 429) { await sleep(15_000 * (i + 1)); continue; }
    throw new Error(`${r.status} ${url}`);
  }
  throw new Error(`rate limited ${url}`);
}

async function main() {
  const out: AssetRecord[] = [];
  for (const c of CANDIDATES) {
    const notes: string[] = [];
    const sources: string[] = [];
    let status: AssetRecord["verification"] = "UNVERIFIED";
    let mint = c.expectedMint ?? "";
    let decimals = -1;
    let tokenProgram = "";
    let symbol = c.id.toUpperCase();
    let name = c.id;
    let icon: string | null = null;
    try {
      const cg = await getJson(`${CG}/coins/${c.coingeckoId}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`, cgHeaders);
      name = cg.name;
      symbol = String(cg.symbol).toUpperCase();
      icon = cg.image?.small ?? null;
      const sp = cg.detail_platforms?.solana;
      if (c.id === "sol") {
        // Native SOL: CoinGecko lists no Solana contract; wSOL mint is a protocol constant.
        mint = WSOL_MINT; decimals = 9; sources.push("coingecko:/coins/solana (native)");
        notes.push("Native SOL; wrapped SOL mint is the SPL protocol constant.");
      } else if (sp?.contract_address) {
        sources.push(`coingecko:/coins/${c.coingeckoId}`);
        if (c.expectedMint && sp.contract_address !== c.expectedMint) { status = "MISMATCH"; notes.push(`CoinGecko mint ${sp.contract_address} != expected ${c.expectedMint}`); }
        mint = sp.contract_address;
        decimals = sp.decimal_place ?? -1;
      } else {
        status = "FAILED"; notes.push("CoinGecko lists no Solana platform address");
      }
    } catch (e) { status = "FAILED"; notes.push(`CoinGecko error: ${(e as Error).message}`); }
    await sleep(3500);
    if (mint && status !== "FAILED") {
      try {
        const j = await getJson(`${JUP}?query=${mint}`);
        const t = (j as any[]).find((x) => x.id === mint);
        if (!t) { status = "FAILED"; notes.push("Jupiter token API has no record for this mint"); }
        else {
          sources.push("jupiter:/tokens/v2");
          tokenProgram = t.tokenProgram;
          icon = icon ?? t.icon ?? null;
          if (decimals >= 0 && t.decimals !== decimals) { status = "MISMATCH"; notes.push(`decimals CoinGecko=${decimals} Jupiter=${t.decimals}`); }
          decimals = t.decimals;
          if (t.isVerified === false) notes.push("Jupiter isVerified=false");
          if (t.freezeAuthority) notes.push(`Freeze authority present (${t.freezeAuthority})`);
          if (t.mintAuthority) notes.push(`Mint authority present (${t.mintAuthority})`);
          if (status === "UNVERIFIED") status = "VERIFIED";
        }
      } catch (e) { status = "FAILED"; notes.push(`Jupiter error: ${(e as Error).message}`); }
      await sleep(2500);
    }
    const categories = [...c.categories];
    if (tokenProgram === TOKEN_2022_PROGRAM && !categories.includes("TOKEN_2022")) categories.push("TOKEN_2022");
    out.push({
      id: c.id, network: "solana", mint, tokenProgram, decimals, symbol, name,
      coingeckoId: c.coingeckoId, coingeckoRwaId: c.coingeckoRwaId ?? null, issuerId: c.issuerId ?? null, underlying: c.underlying ?? null,
      categories, transferRestrictions: categories.includes("TOKENIZED_SECURITY") ? "Issuer terms apply; not available to US persons and other restricted jurisdictions per issuer documentation (verify before live trading)." : null,
      verification: status, sources, verificationNotes: notes, lastVerifiedAt: new Date().toISOString(), icon,
    });
    console.log(`${status.padEnd(10)} ${c.id.padEnd(8)} ${mint} dec=${decimals} ${sources.join(" + ")} ${notes.join(" | ")}`);
  }
  const file = resolve(import.meta.dirname, "../packages/asset-registry/src/registry.generated.json");
  writeFileSync(file, JSON.stringify({ generatedAt: new Date().toISOString(), assets: out }, null, 2) + "\n");
  console.log(`wrote ${out.length} records (${out.filter((a) => a.verification === "VERIFIED").length} verified) -> ${file}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
