/**
 * Owner tool for the restricted mainnet QA ledger (docs/MAINNET_QA_PLAN.md). Runs locally, offline except `reconcile`.
 *
 *   pnpm qa:ledger status
 *   pnpm qa:ledger authorize --wallet <addr> --step Q1a --max-usd 2.50 --ttl-min 15 --owner-ref "owner message <date/time>: authorize Q1a"
 *   pnpm qa:ledger kill ["reason"]          engage the kill switch (creates the kill file)
 *   pnpm qa:ledger unkill                   release it (owner decision)
 *   pnpm qa:ledger reconcile <reserveId>    read the on-chain status of a submitted transaction
 *   pnpm qa:ledger release <reserveId> --confirmed-not-landed --reason "..."   free cap for a tx proven not to have landed
 *   pnpm qa:ledger settle  <reserveId> --confirmed-landed   [--slot N]          close an unknown tx that you verified landed OK
 *
 * `authorize` is THE per-transaction owner authorization: the gate refuses every mainnet transaction without one. It is
 * single-use, capped in USD, bound to one allowlisted wallet and expires. An assistant may run it ONLY after the owner has
 * explicitly authorized that specific step in writing; the owner message must be quoted in --owner-ref.
 * It never reads or writes any key; the ledger holds no secrets.
 */
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { loadServerEnv, resolveQa } from "../packages/config/src/env";
import { QaGate, fmtUsd, toMicro } from "../apps/web/src/server/qa/gate";
import { FileLedger } from "../apps/web/src/server/qa/ledger";

const [cmd, ...rest] = process.argv.slice(2);
const flags = new Map<string, string>();
const pos: string[] = [];
for (let i = 0; i < rest.length; i++) {
  const a = rest[i]!;
  if (a.startsWith("--")) { const k = a.slice(2); const nxt = rest[i + 1]; if (nxt && !nxt.startsWith("--")) { flags.set(k, nxt); i++; } else flags.set(k, "true"); } else pos.push(a);
}
const die = (m: string): never => { console.error(`qa-ledger: ${m}`); process.exit(1); };

// The CLI must see the same QA configuration the server would: QA_MODE is assumed on here so caps/allowlist resolve.
const src = { ...process.env, QA_MODE: "true", APP_ENV: "qa" } as Record<string, string | undefined>;
let cfg;
try { cfg = resolveQa(loadServerEnv({ ...src, QA_MODE: "true" }), src); } catch (e) { die((e as Error).message); }
const gate = new QaGate(cfg!, new FileLedger(cfg!.ledgerPath), { killEngaged: () => existsSync(cfg!.killFile) });
const now = Date.now();

async function main() {
  switch (cmd) {
    case "status": console.log(JSON.stringify({ ...gate.status(), killFile: cfg!.killFile, ledger: cfg!.ledgerPath }, null, 2)); return;
    case "authorize": {
      if (gate.isKilled()) die("kill switch is engaged");
      const wallet = flags.get("wallet") ?? die("--wallet required");
      const step = flags.get("step") ?? die("--step required");
      const max = flags.get("max-usd") ?? die("--max-usd required");
      const ownerRef = flags.get("owner-ref") ?? die("--owner-ref required (quote the owner's authorization message)");
      if (ownerRef.trim().length < 12) die("--owner-ref must describe the owner's authorization");
      const ttl = Number(flags.get("ttl-min") ?? "15");
      if (!gate.walletAllowed(wallet)) die("wallet is not on QA_WALLET_ALLOWLIST");
      const maxMicro = toMicro(max);
      if (maxMicro > gate.perTxCapMicro) die(`--max-usd exceeds the per-transaction cap $${fmtUsd(gate.perTxCapMicro)}`);
      const st = gate.state();
      if (st.committedMicro + maxMicro > gate.totalCapMicro) die(`--max-usd would exceed the total cap (committed $${fmtUsd(st.committedMicro)} of $${fmtUsd(gate.totalCapMicro)})`);
      if (!(ttl > 0 && ttl <= 60)) die("--ttl-min must be 1..60");
      const id = randomUUID();
      gate.record({ type: "step-auth", id, at: now, stepId: step, wallet, maxMicro: maxMicro.toString(), expiresAt: now + ttl * 60_000, ownerRef });
      console.log(`authorized ${step}: up to $${fmtUsd(maxMicro)} for ${wallet}, expires ${new Date(now + ttl * 60_000).toISOString()} (single use)`);
      return;
    }
    case "kill": mkdirSync(dirname(cfg!.killFile), { recursive: true }); writeFileSync(cfg!.killFile, `${new Date().toISOString()} ${pos[0] ?? "manual"}\n`, { mode: 0o600 }); console.log("kill switch engaged"); return;
    case "unkill": if (existsSync(cfg!.killFile)) unlinkSync(cfg!.killFile); console.log("kill switch released"); return;
    case "reconcile": {
      const id = pos[0] ?? die("reserve id required");
      const sub = [...gate.ledger.load()].reverse().find((e) => e.type === "submitted" && e.id === id);
      if (!sub || sub.type !== "submitted") die("no submitted signature recorded for that reserve (it may never have been sent)");
      const rpcUrl = process.env.SOLANA_MAINNET_RPC_URL || "https://api.mainnet-beta.solana.com";
      const r = await fetch(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSignatureStatuses", params: [[sub.signature], { searchTransactionHistory: true }] }) });
      const j = (await r.json()) as { result?: { value: unknown[] } };
      console.log(JSON.stringify({ signature: sub.signature, status: j.result?.value?.[0] ?? null }, null, 2));
      return;
    }
    case "release": {
      const id = pos[0] ?? die("reserve id required");
      if (flags.get("confirmed-not-landed") !== "true") die("pass --confirmed-not-landed after verifying on a block explorer that the transaction never landed");
      gate.record({ type: "release", id, at: now, reason: flags.get("reason") ?? "owner reconciled: not landed" });
      console.log("released"); return;
    }
    case "settle": {
      const id = pos[0] ?? die("reserve id required");
      if (flags.get("confirmed-landed") !== "true") die("pass --confirmed-landed after verifying the transaction landed without error");
      const sub = [...gate.ledger.load()].reverse().find((e) => e.type === "submitted" && e.id === id);
      gate.record({ type: "settle", id, at: now, signature: sub && sub.type === "submitted" ? sub.signature : "owner-verified", slot: flags.get("slot") ? Number(flags.get("slot")) : null, outcome: "MAINNET_SETTLED" });
      console.log("settled (owner-reconciled)"); return;
    }
    default: die("usage: status | authorize | kill | unkill | reconcile | release | settle");
  }
}
main().catch((e) => die((e as Error).message));
