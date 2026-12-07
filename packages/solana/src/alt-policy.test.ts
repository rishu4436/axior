import { describe, expect, it } from "vitest";
import { Keypair, PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction, AddressLookupTableProgram } from "@solana/web3.js";
import { inspectSemantics, ALT_PROGRAM, ALT_MAX_EXTEND_ADDRESSES, type LookupTableState } from "./index";

/**
 * Safe policy extension for user-created Address Lookup Table instructions (the gap that kept Kamino's
 * KTX instruction API read-only: its transactions create and extend a per-user lookup table).
 * Uses the official ALT instruction builders, so the layouts are the real on-chain ones.
 */
const BH = "GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi";
const wallet = Keypair.generate().publicKey;
const other = Keypair.generate().publicKey;
const noTables = new Map<string, LookupTableState>();

async function inspect(ixs: TransactionInstruction[], payer = wallet) {
  const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: BH, instructions: ixs }).compileToV0Message();
  return inspectSemantics(new VersionedTransaction(msg), { wallet: wallet.toBase58(), mints: [], tables: noTables });
}
const codes = (r: Awaited<ReturnType<typeof inspect>>, sev?: string) => r.findings.filter((f) => !sev || f.severity === sev).map((f) => f.code);

describe("lookup-table instruction policy", () => {
  it("allows a canonical wallet-owned CreateLookupTable followed by a small Extend (the Kamino pattern) and reports them as info", async () => {
    const [create, table] = AddressLookupTableProgram.createLookupTable({ authority: wallet, payer: wallet, recentSlot: 123_456_789 });
    const extend = AddressLookupTableProgram.extendLookupTable({ lookupTable: table, authority: wallet, payer: wallet, addresses: [Keypair.generate().publicKey, Keypair.generate().publicKey] });
    const r = await inspect([create, extend]);
    expect(r.ok).toBe(true);
    expect(codes(r)).toEqual(["ALT_USER_CREATE", "ALT_USER_EXTEND"]);
    expect(r.findings.every((f) => f.severity === "info")).toBe(true);
    expect(r.instructions.map((i) => i.kind)).toEqual(["CreateLookupTable", "ExtendLookupTable"]);
    expect(r.instructions[0]!.program).toBe("Address Lookup Table");
  });

  it("blocks Create when the authority or payer is not the wallet", async () => {
    const [c1] = AddressLookupTableProgram.createLookupTable({ authority: other, payer: wallet, recentSlot: 1 });
    const [c2] = AddressLookupTableProgram.createLookupTable({ authority: wallet, payer: other, recentSlot: 1 });
    for (const ix of [c1, c2]) {
      const r = await inspect([ix]);
      expect(r.ok).toBe(false);
      expect(codes(r, "block")).toContain("ALT_CREATE_FOREIGN");
    }
  });

  it("blocks Create whose table address is not the canonical PDA of (authority, slot)", async () => {
    const [create] = AddressLookupTableProgram.createLookupTable({ authority: wallet, payer: wallet, recentSlot: 77 });
    const forged = new TransactionInstruction({ programId: create.programId, data: create.data, keys: create.keys.map((k, i) => (i === 0 ? { ...k, pubkey: Keypair.generate().publicKey } : k)) });
    const r = await inspect([forged]);
    expect(r.ok).toBe(false);
    expect(codes(r, "block")).toContain("ALT_CREATE_ADDRESS");
  });

  it("blocks Extend with a foreign authority or payer, an oversized batch, or a length-mismatched payload", async () => {
    const table = Keypair.generate().publicKey;
    const addrs = (n: number) => Array.from({ length: n }, () => Keypair.generate().publicKey);
    const foreignAuth = AddressLookupTableProgram.extendLookupTable({ lookupTable: table, authority: other, payer: wallet, addresses: addrs(1) });
    const foreignPayer = AddressLookupTableProgram.extendLookupTable({ lookupTable: table, authority: wallet, payer: other, addresses: addrs(1) });
    const big = AddressLookupTableProgram.extendLookupTable({ lookupTable: table, authority: wallet, payer: wallet, addresses: addrs(ALT_MAX_EXTEND_ADDRESSES + 1) });
    const ok = AddressLookupTableProgram.extendLookupTable({ lookupTable: table, authority: wallet, payer: wallet, addresses: addrs(ALT_MAX_EXTEND_ADDRESSES) });
    const truncated = new TransactionInstruction({ programId: ok.programId, keys: ok.keys, data: ok.data.subarray(0, ok.data.length - 32) });
    for (const [ix, code] of [[foreignAuth, "ALT_EXTEND_FOREIGN"], [foreignPayer, "ALT_EXTEND_PAYER"], [big, "ALT_EXTEND_SIZE"], [truncated, "ALT_EXTEND_SIZE"]] as const) {
      const r = await inspect([ix]);
      expect(r.ok, code).toBe(false);
      expect(codes(r, "block")).toContain(code);
    }
    expect((await inspect([ok])).ok).toBe(true);
  });

  it("blocks Close to anyone but the wallet; warns on wallet-authorised Freeze/Deactivate; blocks foreign ones", async () => {
    const table = Keypair.generate().publicKey;
    const closeOther = AddressLookupTableProgram.closeLookupTable({ lookupTable: table, authority: wallet, recipient: other });
    const closeSelf = AddressLookupTableProgram.closeLookupTable({ lookupTable: table, authority: wallet, recipient: wallet });
    expect(codes(await inspect([closeOther]), "block")).toContain("ALT_CLOSE_TO_OTHER");
    const self = await inspect([closeSelf]);
    expect(self.ok).toBe(true);
    expect(codes(self)).toEqual(["ALT_CLOSE"]);
    const freeze = await inspect([AddressLookupTableProgram.freezeLookupTable({ lookupTable: table, authority: wallet })]);
    expect(freeze.ok).toBe(true);
    expect(codes(freeze, "warn")).toEqual(["ALT_ADMIN"]);
    const deact = await inspect([AddressLookupTableProgram.deactivateLookupTable({ lookupTable: table, authority: other })]);
    expect(codes(deact, "block")).toContain("ALT_ADMIN_FOREIGN");
  });

  it("an unknown ALT instruction tag is blocked", async () => {
    const data = Buffer.alloc(4);
    data.writeUInt32LE(9);
    const r = await inspect([new TransactionInstruction({ programId: new PublicKey(ALT_PROGRAM), keys: [], data })]);
    expect(r.ok).toBe(false);
    expect(codes(r, "block")).toContain("UNKNOWN_PROGRAM");
  });

  it("does not weaken the other rules: an ALT instruction cannot smuggle a wallet SetAuthority or a foreign program past inspection", async () => {
    const [create] = AddressLookupTableProgram.createLookupTable({ authority: wallet, payer: wallet, recentSlot: 5 });
    const evil = new TransactionInstruction({ programId: Keypair.generate().publicKey, keys: [], data: Buffer.alloc(1) });
    const assign = SystemProgram.assign({ accountPubkey: wallet, programId: other });
    const r = await inspect([create, evil, assign]);
    expect(r.ok).toBe(false);
    expect(codes(r, "block")).toEqual(expect.arrayContaining(["UNKNOWN_PROGRAM", "ASSIGN_WALLET"]));
  });
});
