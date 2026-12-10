import { describe, expect, it } from "vitest";
import { Keypair, SystemProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { messageHashOf } from "./semantics";
import { validatePartiallySigned } from "./partial";

const user = Keypair.generate(), keeper = Keypair.generate(), executor = Keypair.generate();
function build() {
  const ixs = [user, keeper, executor].map((k) => SystemProgram.transfer({ fromPubkey: k.publicKey, toPubkey: user.publicKey, lamports: 1 }));
  return new VersionedTransaction(new TransactionMessage({ payerKey: user.publicKey, recentBlockhash: "GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi", instructions: ixs }).compileToV0Message());
}
const b64 = (t: VersionedTransaction) => Buffer.from(t.serialize()).toString("base64");

describe("validatePartiallySigned (perps: executor co-signs after the user)", () => {
  it("accepts user + keeper signatures with only the executor pending", async () => {
    const t = build(); t.sign([keeper]); const h = await messageHashOf(t); t.sign([user]);
    await expect(validatePartiallySigned(b64(t), { messageHash: h, mustSign: [user.publicKey.toBase58(), keeper.publicKey.toBase58()], mayBePending: [executor.publicKey.toBase58()] })).resolves.toBeTruthy();
  });
  it("refuses a missing user signature, a message change and a forged signature", async () => {
    const t = build(); t.sign([keeper]); const h = await messageHashOf(t);
    const o = { messageHash: h, mustSign: [user.publicKey.toBase58(), keeper.publicKey.toBase58()], mayBePending: [executor.publicKey.toBase58()] };
    await expect(validatePartiallySigned(b64(t), o)).rejects.toThrow(/Missing signature/);
    t.sign([user]);
    await expect(validatePartiallySigned(b64(t), { ...o, messageHash: "0".repeat(64) })).rejects.toThrow(/hash mismatch/);
    t.signatures[1] = new Uint8Array(64).fill(7);
    await expect(validatePartiallySigned(b64(t), o)).rejects.toThrow(/verification failed/);
  });
  it("a pending signature is allowed only for the named executor", async () => {
    const t = build(); t.sign([user]); const h = await messageHashOf(t);
    await expect(validatePartiallySigned(b64(t), { messageHash: h, mustSign: [user.publicKey.toBase58()], mayBePending: [executor.publicKey.toBase58()] })).rejects.toThrow(/Missing signature/);
  });
});

import { DEFAULT_ALLOWLIST, PERPS_ALLOWLIST, PERPS_EXTRA_PROGRAMS, PROGRAMS } from "./programs";
describe("perps-only allowlist", () => {
  it("Doves oracle and the Ed25519 precompile are allowed for perps inspection only, never for spot/lending", () => {
    for (const p of Object.values(PERPS_EXTRA_PROGRAMS)) { expect(DEFAULT_ALLOWLIST.has(p)).toBe(false); expect(PERPS_ALLOWLIST.has(p)).toBe(true); }
    expect(PERPS_ALLOWLIST.has(PROGRAMS.JUPITER_PERPS)).toBe(true);
  });
});
