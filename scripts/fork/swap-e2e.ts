/**
 * Surfpool fork swap evidence run. Requires `surfpool start --network mainnet` on 127.0.0.1:8899.
 * Funds a LOCAL TEST keypair (.fork/, gitignored) via cheatcodes, then runs the full lifecycle.
 * Output: docs/evidence/fork/swap-<pair>.json (signatures are LOCAL SURFPOOL signatures, not mainnet).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { loadOrCreateTestKeypair } from "./keygen";
import { forkSwap, FORK_RPC } from "./lib";
import { forkSetLamports, forkSetTokenBalance, PROGRAMS } from "../../packages/solana/src/index";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const NVDAX = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";

const kp = loadOrCreateTestKeypair(".fork/test-wallet-1.json");
const wallet = kp.publicKey.toBase58();
await forkSetLamports(FORK_RPC, wallet, 5_000_000_000n);
await forkSetTokenBalance(FORK_RPC, wallet, USDC, 500_000_000n, PROGRAMS.TOKEN);
mkdirSync("docs/evidence/fork", { recursive: true });
const runs: [string, string, string, string][] = [
  ["sol-usdc", SOL, USDC, "100000000"],
  ["usdc-jup", USDC, JUP, "25000000"],
  ["usdc-nvdax", USDC, NVDAX, "20000000"],
];
for (const [name, a, b, amt] of runs) {
  try {
    const { steps } = await forkSwap(kp, a, b, amt);
    const out = { classification: "FORK", note: "Executed on a LOCAL Surfpool fork of mainnet-beta with a locally generated test keypair funded by Surfpool cheatcodes. Not a mainnet transaction.", wallet, ranAt: new Date().toISOString(), ...steps };
    writeFileSync(`docs/evidence/fork/swap-${name}.json`, JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
    const r = steps.receipt as any;
    console.log(`${name}: ${r.signature} slot ${r.slot} in ${r.actualInAtomic} out ${r.actualOutAtomic} (quoted ${r.quotedOutAtomic}, min ${r.minimumOutAtomic}) shortfall ${r.shortfallBps}bps`);
  } catch (e: any) {
    writeFileSync(`docs/evidence/fork/swap-${name}-blocked.json`, JSON.stringify({ classification: "FORK", outcome: "BLOCKED_BEFORE_SUBMIT", reason: e.message, ranAt: new Date().toISOString(), ...(e.steps ?? {}), logsTail: (e.logs ?? []).slice(-12) }, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
    console.error(name, "FAILED:", e.message, JSON.stringify(e.steps ?? {}, (_k, v) => (typeof v === "bigint" ? v.toString() : v)).slice(0, 2000), (e.logs ?? []).slice(-15).join("\n"));
  }
  await new Promise((r) => setTimeout(r, 2500));
}
