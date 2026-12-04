/** Captures offline test fixtures: a real Jupiter /build response, its on-chain lookup tables, and a real fork tx meta. */
import { writeFileSync, readFileSync } from "node:fs";
import { getMultipleAccounts, rpc } from "../../packages/solana/src/index";

const F = "packages/solana/src/__fixtures__";
const taker = "EZScRznXujXVACcLEUrtvAu49afDAsHCzhDZwEWaBk2d";
const b = await (await fetch(`https://api.jup.ag/swap/v2/build?inputMint=So11111111111111111111111111111111111111112&outputMint=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&amount=100000000&slippageBps=50&taker=${taker}`)).json();
const alts = Object.keys(b.addressesByLookupTableAddress ?? {});
const accs = await getMultipleAccounts("https://api.mainnet-beta.solana.com", alts);
writeFileSync(`${F}/jupiter-build-sol-usdc.json`, JSON.stringify({ capturedAt: new Date().toISOString(), taker, body: b, lookupTables: accs.map((a) => a && { address: a.pubkey, owner: a.owner, dataBase64: Buffer.from(a.data).toString("base64") }) }, null, 1));
const ev = JSON.parse(readFileSync("docs/evidence/fork/swap-usdc-nvdax.json", "utf8"));
const meta = await rpc("http://127.0.0.1:8899", "getTransaction", [ev.receipt.signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }]);
writeFileSync(`${F}/fork-tx-usdc-nvdax.json`, JSON.stringify({ note: "Real getTransaction result from a LOCAL Surfpool fork (classification FORK)", receipt: ev.receipt, meta }, null, 1));
console.log("alts", alts.length, "meta", !!meta);
