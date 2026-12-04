/** Captures a REAL Jupiter /swap/v2/order response (with taker) as a test fixture. No signing, no sending. */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
const taker = process.argv[2];
if (!taker) throw new Error("usage: tsx scripts/capture-jupiter-fixture.ts <takerPubkey>");
const qs = new URLSearchParams({ inputMint: "So11111111111111111111111111111111111111112", outputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", amount: "10000000", slippageBps: "50", taker });
const r = await fetch(`https://api.jup.ag/swap/v2/order?${qs}`);
const body = await r.json();
const out = resolve(import.meta.dirname, "../packages/solana/src/__fixtures__/jupiter-order-sol-usdc.json");
writeFileSync(out, JSON.stringify({ capturedAt: new Date().toISOString(), request: Object.fromEntries(qs), status: r.status, body }, null, 2));
console.log(r.status, body.router, body.outAmount, body.transaction ? `tx ${body.transaction.length} b64 chars` : `no tx: ${body.errorMessage ?? body.error}`);
