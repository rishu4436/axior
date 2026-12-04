/**
 * Generates (once) a LOCAL TEST keypair under .fork/ (gitignored). These keys only ever
 * hold Surfpool-fork balances created by cheatcodes; they are never funded on mainnet.
 */
import { Keypair } from "@solana/web3.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function loadOrCreateTestKeypair(path: string): Keypair {
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 });
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8")) as number[]));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(loadOrCreateTestKeypair(process.argv[2] ?? ".fork/test-wallet-1.json").publicKey.toBase58());
}
