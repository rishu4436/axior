import { describe, expect, it } from "vitest";
import { Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction, AddressLookupTableAccount } from "@solana/web3.js";
import build from "./__fixtures__/jupiter-build-sol-usdc.json";
import forkTx from "./__fixtures__/fork-tx-usdc-nvdax.json";
import {
  assembleSwapTransaction, buildSchema, decodeLookupTable, inspectSemantics, associatedTokenAddress, validateSignedAgainstPrepared, verifySignatures,
  reconcile, isLoopbackUrl, PROGRAMS, ALT_PROGRAM, type LookupTableState,
} from "./index";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const BH = "GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi";

function tables(): Map<string, LookupTableState> {
  const m = new Map<string, LookupTableState>();
  for (const t of build.lookupTables) if (t) m.set(t.address, decodeLookupTable(t.address, t.owner, Uint8Array.from(Buffer.from(t.dataBase64, "base64"))));
  return m;
}
const B = buildSchema.parse(build.body);

describe("address lookup tables (real on-chain account data)", () => {
  it("decodes tables and Jupiter's claimed addresses match on-chain state", () => {
    const t = tables();
    expect(t.size).toBe(Object.keys(B.addressesByLookupTableAddress ?? {}).length);
    for (const [addr, claimed] of Object.entries(B.addressesByLookupTableAddress ?? {})) {
      const s = t.get(addr)!;
      expect(s.owner).toBe(ALT_PROGRAM);
      expect(s.addresses.slice(0, claimed.length)).toEqual(claimed);
    }
  });
  it("refuses to assemble when Jupiter's table contents differ from chain (substitution attack)", () => {
    const t = tables();
    const [addr] = [...t.keys()];
    const forged = { ...B, addressesByLookupTableAddress: { ...B.addressesByLookupTableAddress, [addr!]: [Keypair.generate().publicKey.toBase58(), ...t.get(addr!)!.addresses.slice(1)] } };
    expect(() => assembleSwapTransaction(forged, build.taker, BH, t)).toThrow(/do not match on-chain/);
  });
  it("refuses unknown tables", () => {
    expect(() => assembleSwapTransaction(B, build.taker, BH, new Map())).toThrow(/not loaded/);
  });
});

describe("semantic inspection of a real Jupiter /build swap", () => {
  it("assembles a v0 tx, resolves ALT accounts, decodes the WSOL wrap transfer and close-to-self", async () => {
    const t = tables();
    const tx = assembleSwapTransaction(B, build.taker, BH, t);
    expect(tx.message.version).toBe(0);
    const r = await inspectSemantics(tx, { wallet: build.taker, mints: [SOL, USDC], tables: t });
    expect(r.ok).toBe(true);
    expect(r.signers).toEqual([build.taker]);
    expect(r.findings.filter((f) => f.severity !== "info")).toEqual([]);
    const wsolAta = associatedTokenAddress(build.taker, SOL);
    expect(r.transfers).toContainEqual(expect.objectContaining({ asset: "SOL", amountAtomic: "100000000", from: build.taker, to: wsolAta }));
    expect(r.authorityChanges).toContainEqual(expect.objectContaining({ kind: "CloseAccount", account: wsolAta }));
    expect(r.instructions.map((i) => i.kind)).toContain("JupiterRoute");
    expect(r.accounts.some((a) => a.source === "lookup")).toBe(true);
    expect(r.messageHash).toMatch(/^[0-9a-f]{64}$/);
  });

  function withExtra(ix: TransactionInstruction) {
    const t = tables();
    const base = assembleSwapTransaction(B, build.taker, BH, t);
    const alts = [...t.values()].map((s) => new AddressLookupTableAccount({ key: new PublicKey(s.address), state: { deactivationSlot: BigInt(s.deactivationSlot), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, authority: s.authority ? new PublicKey(s.authority) : undefined, addresses: s.addresses.map((a) => new PublicKey(a)) } }));
    const decompiled = TransactionMessage.decompile(base.message, { addressLookupTableAccounts: alts });
    decompiled.instructions.push(ix);
    return { tx: new VersionedTransaction(decompiled.compileToV0Message(alts)), t };
  }
  const usdcAta = () => associatedTokenAddress(build.taker, USDC);
  const attacker = Keypair.generate().publicKey;

  it("BLOCKS a hidden SetAuthority on the user's token account", async () => {
    const data = Buffer.concat([Buffer.from([6, 2, 1]), attacker.toBuffer()]);
    const { tx, t } = withExtra(new TransactionInstruction({ programId: new PublicKey(PROGRAMS.TOKEN), keys: [{ pubkey: new PublicKey(usdcAta()), isSigner: false, isWritable: true }, { pubkey: new PublicKey(build.taker), isSigner: true, isWritable: false }], data }));
    const r = await inspectSemantics(tx, { wallet: build.taker, mints: [SOL, USDC], tables: t });
    expect(r.ok).toBe(false);
    expect(r.findings.map((f) => f.code)).toContain("SET_AUTHORITY");
  });
  it("BLOCKS a hidden Approve delegating the user's tokens", async () => {
    const data = Buffer.alloc(9); data[0] = 4; data.writeBigUInt64LE(10n ** 12n, 1);
    const { tx, t } = withExtra(new TransactionInstruction({ programId: new PublicKey(PROGRAMS.TOKEN), keys: [{ pubkey: new PublicKey(usdcAta()), isSigner: false, isWritable: true }, { pubkey: attacker, isSigner: false, isWritable: false }, { pubkey: new PublicKey(build.taker), isSigner: true, isWritable: false }], data }));
    const r = await inspectSemantics(tx, { wallet: build.taker, mints: [SOL, USDC], tables: t });
    expect(r.ok).toBe(false);
    expect(r.findings.map((f) => f.code)).toContain("APPROVE_DELEGATE");
  });
  it("WARNS on a SOL transfer to an external address and decodes amount + destination", async () => {
    const data = Buffer.alloc(12); data.writeUInt32LE(2, 0); data.writeBigUInt64LE(123_456n, 4);
    const { tx, t } = withExtra(new TransactionInstruction({ programId: new PublicKey(PROGRAMS.SYSTEM), keys: [{ pubkey: new PublicKey(build.taker), isSigner: true, isWritable: true }, { pubkey: attacker, isSigner: false, isWritable: true }], data }));
    const r = await inspectSemantics(tx, { wallet: build.taker, mints: [SOL, USDC], tables: t });
    expect(r.transfers).toContainEqual(expect.objectContaining({ asset: "SOL", amountAtomic: "123456", to: attacker.toBase58() }));
    expect(r.findings.find((f) => f.code === "SOL_TRANSFER_EXTERNAL")?.severity).toBe("warn");
  });
  it("BLOCKS an extra signer and a foreign fee payer", async () => {
    const other = Keypair.generate().publicKey;
    const { tx, t } = withExtra(new TransactionInstruction({ programId: new PublicKey(PROGRAMS.MEMO), keys: [{ pubkey: other, isSigner: true, isWritable: false }], data: Buffer.from("x") }));
    const r = await inspectSemantics(tx, { wallet: build.taker, mints: [SOL, USDC], tables: t });
    expect(r.findings.map((f) => f.code)).toContain("EXTRA_SIGNER");
    const r2 = await inspectSemantics(assembleSwapTransaction(B, build.taker, BH, t), { wallet: other.toBase58(), mints: [SOL, USDC], tables: t });
    expect(r2.findings.map((f) => f.code)).toContain("FEE_PAYER");
  });
  it("BLOCKS unresolvable lookup tables", async () => {
    const t = tables();
    const tx = assembleSwapTransaction(B, build.taker, BH, t);
    const r = await inspectSemantics(tx, { wallet: build.taker, mints: [SOL, USDC], tables: new Map() });
    expect(r.ok).toBe(false);
    expect(r.findings.map((f) => f.code)).toContain("ALT_UNRESOLVED");
  });
});

describe("authorization binding: signed bytes must equal inspected bytes", () => {
  it("accepts the exact inspected message signed by the wallet; rejects tampering and bad signatures", async () => {
    const kp = Keypair.generate();
    const t = tables();
    const b2 = { ...B, setupInstructions: B.setupInstructions.map((i) => ({ ...i, accounts: i.accounts.map((a) => (a.pubkey === build.taker ? { ...a, pubkey: kp.publicKey.toBase58() } : a)) })), swapInstruction: { ...B.swapInstruction, accounts: B.swapInstruction.accounts.map((a) => (a.pubkey === build.taker ? { ...a, pubkey: kp.publicKey.toBase58() } : a)) }, cleanupInstruction: B.cleanupInstruction ? { ...B.cleanupInstruction, accounts: B.cleanupInstruction.accounts.map((a) => (a.pubkey === build.taker ? { ...a, pubkey: kp.publicKey.toBase58() } : a)) } : null };
    const tx = assembleSwapTransaction(b2, kp.publicKey.toBase58(), BH, t);
    const insp = await inspectSemantics(tx, { wallet: kp.publicKey.toBase58(), mints: [SOL, USDC], tables: t });
    tx.sign([kp]);
    expect(verifySignatures(tx)).toBe(true);
    const signed = Buffer.from(tx.serialize()).toString("base64");
    await expect(validateSignedAgainstPrepared(signed, insp.messageHash)).resolves.toBeInstanceOf(VersionedTransaction);
    // A different blockhash = a different message: refused even though validly signed.
    const tx2 = assembleSwapTransaction(b2, kp.publicKey.toBase58(), "11111111111111111111111111111111", t);
    tx2.sign([kp]);
    await expect(validateSignedAgainstPrepared(Buffer.from(tx2.serialize()).toString("base64"), insp.messageHash)).rejects.toThrow(/message hash mismatch/);
    // Corrupted signature: refused.
    const bad = VersionedTransaction.deserialize(Buffer.from(signed, "base64"));
    const sig0 = bad.signatures[0]!;
    sig0[0] = (sig0[0] ?? 0) ^ 0xff;
    await expect(validateSignedAgainstPrepared(Buffer.from(bad.serialize()).toString("base64"), insp.messageHash)).rejects.toThrow(/Signature verification failed/);
  });
});

describe("settlement reconciliation (real Surfpool fork transaction)", () => {
  it("recomputes paid/received from pre/post balances and matches the recorded receipt", () => {
    const rc = forkTx.receipt;
    const r = reconcile(forkTx.meta as any, { classification: "FORK", cluster: rc.cluster, signature: rc.signature, wallet: rc.wallet, inputMint: rc.inputMint, outputMint: rc.outputMint, quotedInAtomic: rc.quotedInAtomic, quotedOutAtomic: rc.quotedOutAtomic, minimumOutAtomic: rc.minimumOutAtomic, messageHash: rc.messageHash, now: 0 });
    expect(r.classification).toBe("FORK");
    expect(r.actualInAtomic).toBe(rc.quotedInAtomic); // exact-in swap: the full input is spent
    expect(r.actualOutAtomic).toBe(rc.actualOutAtomic);
    expect(BigInt(r.actualOutAtomic) >= BigInt(rc.minimumOutAtomic)).toBe(true);
    expect(r.minimumRespected).toBe(true);
    expect(r.err).toBeNull();
    expect(r.feeLamports).toBe(String((forkTx.meta as any).meta.fee));
  });
  it("flags a fill below the minimum as not respected", () => {
    const rc = forkTx.receipt;
    const r = reconcile(forkTx.meta as any, { classification: "FORK", cluster: "x", signature: "s", wallet: rc.wallet, inputMint: rc.inputMint, outputMint: rc.outputMint, quotedInAtomic: rc.quotedInAtomic, quotedOutAtomic: rc.quotedOutAtomic, minimumOutAtomic: (BigInt(rc.actualOutAtomic) + 1n).toString(), messageHash: "h", now: 0 });
    expect(r.minimumRespected).toBe(false);
  });
});

describe("fork target identification", () => {
  it("only loopback URLs qualify", () => {
    expect(isLoopbackUrl("http://127.0.0.1:8899")).toBe(true);
    expect(isLoopbackUrl("http://localhost:8899")).toBe(true);
    expect(isLoopbackUrl("https://api.mainnet-beta.solana.com")).toBe(false);
    expect(isLoopbackUrl("http://127.0.0.1.evil.com")).toBe(false);
    expect(isLoopbackUrl("not a url")).toBe(false);
  });
});
