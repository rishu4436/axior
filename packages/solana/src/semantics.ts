import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { PROGRAMS, PROGRAM_LABELS } from "./programs";

/** Address Lookup Table program. Instructions are decoded and policy-checked below (see ALT_* findings). */
const ALT_PROGRAM_ID = "AddressLookupTab1e1111111111111111111111111";

/**
 * Semantic transaction inspection (Milestone 2).
 *
 * Goes beyond the program allowlist: resolves every account (static keys and
 * address-lookup-table entries, verified against on-chain table data), decodes the
 * instructions AXIOR understands (System, SPL Token / Token-2022, ATA, Compute
 * Budget) into amounts / destinations / authorities, and applies a signing policy.
 *
 * Policy outcomes per finding: "info" (shown), "warn" (shown prominently, signing
 * still possible), "block" (signing refused).
 */

export const ALT_PROGRAM = ALT_PROGRAM_ID;

/** Most addresses a single ExtendLookupTable instruction may add under the signing policy (rent stays below ~0.01 SOL). */
export const ALT_MAX_EXTEND_ADDRESSES = 30;

export type Severity = "info" | "warn" | "block";
export interface Finding { severity: Severity; code: string; message: string; instruction?: number }

export interface ResolvedAccount {
  index: number;
  pubkey: string;
  signer: boolean;
  writable: boolean;
  source: "static" | "lookup";
  table?: string;
  tableIndex?: number;
}

export interface DecodedInstruction {
  index: number;
  programId: string;
  program: string;
  kind: string;
  /** Human-readable decoded fields (amounts are atomic integer strings). */
  fields: Record<string, string>;
  accounts: string[];
}

export interface LookupTableState {
  address: string;
  owner: string;
  addresses: string[];
  authority: string | null;
  deactivationSlot: string;
}

export interface SemanticInspection {
  ok: boolean;
  feePayer: string;
  signers: string[];
  accounts: ResolvedAccount[];
  instructions: DecodedInstruction[];
  lookupTables: { address: string; verified: boolean; frozen: boolean; entriesUsed: number }[];
  /** Accounts the wallet must sign for that are writable (lamports/data can change). */
  writableSignerAccounts: string[];
  /** Explicit transfers decoded from System / Token instructions. */
  transfers: { instruction: number; asset: "SOL" | "TOKEN"; amountAtomic: string; from: string; to: string; authority: string; mint?: string }[];
  /** Authority changes, approvals and closes (any of these touching the wallet is blocked unless benign). */
  authorityChanges: { instruction: number; kind: string; account: string; newAuthority: string | null }[];
  findings: Finding[];
  messageHash: string;
}

const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
function u64(b: Uint8Array, o: number): bigint {
  let v = 0n;
  for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[o + i]!);
  return v;
}

/** Decode an on-chain Address Lookup Table account (program AddressLookupTab1e...). */
export function decodeLookupTable(address: string, owner: string, data: Uint8Array): LookupTableState {
  // Layout (solana address-lookup-table program): u32 type tag(=1) | u64 deactivation_slot |
  // u64 last_extended_slot | u8 last_extended_start | Option<Pubkey> authority (1 + 32) | u16 padding | addresses from byte 56.
  if (data.length < 56 || u32(data, 0) !== 1) throw new Error(`Account ${address} is not an initialized lookup table`);
  const deactivationSlot = u64(data, 4);
  const hasAuthority = data[21] === 1;
  const authority = hasAuthority ? new PublicKey(data.slice(22, 54)).toBase58() : null;
  const addresses: string[] = [];
  for (let o = 56; o + 32 <= data.length; o += 32) addresses.push(new PublicKey(data.slice(o, o + 32)).toBase58());
  return { address, owner, addresses, authority, deactivationSlot: deactivationSlot.toString() };
}

export function associatedTokenAddress(owner: string, mint: string, tokenProgram: string = PROGRAMS.TOKEN): string {
  return PublicKey.findProgramAddressSync([new PublicKey(owner).toBuffer(), new PublicKey(tokenProgram).toBuffer(), new PublicKey(mint).toBuffer()], new PublicKey(PROGRAMS.ASSOCIATED_TOKEN))[0].toBase58();
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
  return Buffer.from(d).toString("hex");
}

/** SHA-256 of the serialized message: binds authorization to exactly the bytes inspected. */
export async function messageHashOf(tx: VersionedTransaction): Promise<string> {
  return sha256Hex(tx.message.serialize());
}

/** Resolve all account keys of a v0/legacy message using verified lookup-table states. */
export function resolveAccounts(tx: VersionedTransaction, tables: Map<string, LookupTableState>): { accounts: ResolvedAccount[]; findings: Finding[] } {
  const msg = tx.message;
  const findings: Finding[] = [];
  const h = msg.header;
  const statics = msg.staticAccountKeys.map((k) => k.toBase58());
  const n = statics.length;
  const accounts: ResolvedAccount[] = statics.map((pubkey, i) => {
    const signer = i < h.numRequiredSignatures;
    const writable = signer ? i < h.numRequiredSignatures - h.numReadonlySignedAccounts : i < n - h.numReadonlyUnsignedAccounts;
    return { index: i, pubkey, signer, writable, source: "static" };
  });
  const writableLookups: ResolvedAccount[] = [];
  const readonlyLookups: ResolvedAccount[] = [];
  for (const l of msg.addressTableLookups) {
    const key = l.accountKey.toBase58();
    const t = tables.get(key);
    if (!t) {
      findings.push({ severity: "block", code: "ALT_UNRESOLVED", message: `Lookup table ${key} could not be loaded and verified on-chain` });
      continue;
    }
    if (t.owner !== ALT_PROGRAM) findings.push({ severity: "block", code: "ALT_OWNER", message: `Lookup table ${key} is not owned by the Address Lookup Table program` });
    if (t.deactivationSlot !== "18446744073709551615") findings.push({ severity: "warn", code: "ALT_DEACTIVATING", message: `Lookup table ${key} is deactivating (slot ${t.deactivationSlot})` });
    for (const idx of l.writableIndexes) {
      const pk = t.addresses[idx];
      if (!pk) findings.push({ severity: "block", code: "ALT_INDEX", message: `Lookup table ${key} has no entry ${idx}` });
      else writableLookups.push({ index: -1, pubkey: pk, signer: false, writable: true, source: "lookup", table: key, tableIndex: idx });
    }
    for (const idx of l.readonlyIndexes) {
      const pk = t.addresses[idx];
      if (!pk) findings.push({ severity: "block", code: "ALT_INDEX", message: `Lookup table ${key} has no entry ${idx}` });
      else readonlyLookups.push({ index: -1, pubkey: pk, signer: false, writable: false, source: "lookup", table: key, tableIndex: idx });
    }
  }
  const all = [...accounts, ...writableLookups, ...readonlyLookups].map((a, i) => ({ ...a, index: i }));
  return { accounts: all, findings };
}

function decodeIx(index: number, programId: string, data: Uint8Array, accts: string[]): DecodedInstruction {
  const base = { index, programId, program: PROGRAM_LABELS[programId] ?? "Unrecognized program", accounts: accts };
  if (programId === PROGRAMS.COMPUTE_BUDGET) {
    if (data[0] === 2) return { ...base, kind: "SetComputeUnitLimit", fields: { units: String(u32(data, 1)) } };
    if (data[0] === 3) return { ...base, kind: "SetComputeUnitPrice", fields: { microLamports: u64(data, 1).toString() } };
    if (data[0] === 4) return { ...base, kind: "SetLoadedAccountsDataSizeLimit", fields: { bytes: String(u32(data, 1)) } };
    return { ...base, kind: `ComputeBudget#${data[0]}`, fields: {} };
  }
  if (programId === PROGRAMS.SYSTEM) {
    const tag = u32(data, 0);
    if (tag === 2) return { ...base, kind: "Transfer", fields: { lamports: u64(data, 4).toString(), from: accts[0]!, to: accts[1]! } };
    if (tag === 0) return { ...base, kind: "CreateAccount", fields: { lamports: u64(data, 4).toString(), space: u64(data, 12).toString(), from: accts[0]!, newAccount: accts[1]!, owner: new PublicKey(data.slice(20, 52)).toBase58() } };
    if (tag === 1) return { ...base, kind: "Assign", fields: { account: accts[0]!, newOwner: new PublicKey(data.slice(4, 36)).toBase58() } };
    if (tag === 8) return { ...base, kind: "Allocate", fields: { account: accts[0]! } };
    return { ...base, kind: `System#${tag}`, fields: {} };
  }
  if (programId === PROGRAMS.TOKEN || programId === PROGRAMS.TOKEN_2022) {
    const tag = data[0];
    switch (tag) {
      case 1: return { ...base, kind: "InitializeAccount", fields: { account: accts[0]!, mint: accts[1]!, owner: accts[2]! } };
      case 3: return { ...base, kind: "Transfer", fields: { amount: u64(data, 1).toString(), source: accts[0]!, destination: accts[1]!, authority: accts[2]! } };
      case 4: return { ...base, kind: "Approve", fields: { amount: u64(data, 1).toString(), source: accts[0]!, delegate: accts[1]!, owner: accts[2]! } };
      case 5: return { ...base, kind: "Revoke", fields: { source: accts[0]!, owner: accts[1]! } };
      case 6: return { ...base, kind: "SetAuthority", fields: { account: accts[0]!, authorityType: String(data[1]), newAuthority: data[2] === 1 ? new PublicKey(data.slice(3, 35)).toBase58() : "none", currentAuthority: accts[1]! } };
      case 9: return { ...base, kind: "CloseAccount", fields: { account: accts[0]!, destination: accts[1]!, owner: accts[2]! } };
      case 12: return { ...base, kind: "TransferChecked", fields: { amount: u64(data, 1).toString(), decimals: String(data[9]), source: accts[0]!, mint: accts[1]!, destination: accts[2]!, authority: accts[3]! } };
      case 13: return { ...base, kind: "ApproveChecked", fields: { amount: u64(data, 1).toString(), source: accts[0]!, mint: accts[1]!, delegate: accts[2]!, owner: accts[3]! } };
      case 17: return { ...base, kind: "SyncNative", fields: { account: accts[0]! } };
      case 18: return { ...base, kind: "InitializeAccount3", fields: { account: accts[0]!, mint: accts[1]!, owner: new PublicKey(data.slice(1, 33)).toBase58() } };
      default: return { ...base, kind: `Token#${tag}`, fields: {} };
    }
  }
  if (programId === PROGRAMS.ASSOCIATED_TOKEN) {
    const kind = data.length === 0 || data[0] === 0 ? "CreateATA" : data[0] === 1 ? "CreateATAIdempotent" : `ATA#${data[0]}`;
    return { ...base, kind, fields: { payer: accts[0]!, ata: accts[1]!, owner: accts[2]!, mint: accts[3]! } };
  }
  if (programId === ALT_PROGRAM_ID) {
    const tag = u32(data, 0);
    if (tag === 0) return { ...base, kind: "CreateLookupTable", fields: { table: accts[0]!, authority: accts[1]!, payer: accts[2]!, recentSlot: u64(data, 4).toString(), bump: String(data[12]) } };
    if (tag === 1) return { ...base, kind: "FreezeLookupTable", fields: { table: accts[0]!, authority: accts[1]! } };
    if (tag === 2) return { ...base, kind: "ExtendLookupTable", fields: { table: accts[0]!, authority: accts[1]!, payer: accts[2] ?? "none", addresses: u64(data, 4).toString(), dataBytes: String(data.length) } };
    if (tag === 3) return { ...base, kind: "DeactivateLookupTable", fields: { table: accts[0]!, authority: accts[1]! } };
    if (tag === 4) return { ...base, kind: "CloseLookupTable", fields: { table: accts[0]!, authority: accts[1]!, recipient: accts[2]! } };
    return { ...base, kind: `LookupTable#${tag}`, fields: {} };
  }
  if (programId === PROGRAMS.JUP_LEND_VAULTS || programId === PROGRAMS.JUP_LEND_LENDING || programId === PROGRAMS.JUP_LEND_LIQUIDITY || programId === PROGRAMS.KAMINO_LEND) return { ...base, kind: "LendingOperation", fields: { accounts: String(accts.length), dataBytes: String(data.length) } };
  if (programId === PROGRAMS.JUPITER_SWAP_V6) return { ...base, kind: "JupiterRoute", fields: { accounts: String(accts.length), dataBytes: String(data.length) } };
  if (programId === PROGRAMS.MEMO) return { ...base, kind: "Memo", fields: { text: Buffer.from(data).toString("utf8").slice(0, 120) } };
  return { ...base, kind: "Unknown", fields: { dataBytes: String(data.length) } };
}

export interface SemanticOptions {
  wallet: string;
  /** Mints the user asked to trade (input, output). Used to recognise the wallet's own ATAs. */
  mints: string[];
  tables: Map<string, LookupTableState>;
}

/** Full semantic inspection with the AXIOR signing policy. */
export async function inspectSemantics(tx: VersionedTransaction, o: SemanticOptions): Promise<SemanticInspection> {
  const { accounts, findings } = resolveAccounts(tx, o.tables);
  const keys = accounts.map((a) => a.pubkey);
  const feePayer = keys[0] ?? "";
  const signers = accounts.filter((a) => a.signer).map((a) => a.pubkey);
  if (feePayer !== o.wallet) findings.push({ severity: "block", code: "FEE_PAYER", message: `Fee payer ${feePayer} is not the connected wallet` });
  for (const s of signers) if (s !== o.wallet) findings.push({ severity: "block", code: "EXTRA_SIGNER", message: `Unexpected additional signer ${s}` });

  // The wallet's own token accounts for the traded mints (both token programs).
  const own = new Set<string>([o.wallet]);
  for (const m of o.mints) for (const tp of [PROGRAMS.TOKEN, PROGRAMS.TOKEN_2022]) own.add(associatedTokenAddress(o.wallet, m, tp));

  const instructions: DecodedInstruction[] = [];
  const transfers: SemanticInspection["transfers"] = [];
  const authorityChanges: SemanticInspection["authorityChanges"] = [];
  tx.message.compiledInstructions.forEach((ix, i) => {
    const programId = keys[ix.programIdIndex] ?? "<unresolved>";
    const accts = ix.accountKeyIndexes.map((k) => keys[k] ?? "<unresolved>");
    const d = decodeIx(i, programId, ix.data, accts);
    instructions.push(d);
    const f = d.fields;
    switch (`${programId === PROGRAMS.TOKEN_2022 ? PROGRAMS.TOKEN : programId}:${d.kind}`) {
      case `${PROGRAMS.SYSTEM}:Transfer`:
        transfers.push({ instruction: i, asset: "SOL", amountAtomic: f.lamports!, from: f.from!, to: f.to!, authority: f.from! });
        if (f.from === o.wallet && !own.has(f.to!)) findings.push({ severity: "warn", code: "SOL_TRANSFER_EXTERNAL", message: `Instruction ${i} sends ${f.lamports} lamports from your wallet to ${f.to}, which is not one of your token accounts`, instruction: i });
        break;
      case `${PROGRAMS.SYSTEM}:Assign`:
        if (f.account === o.wallet) findings.push({ severity: "block", code: "ASSIGN_WALLET", message: `Instruction ${i} reassigns your wallet account to program ${f.newOwner}`, instruction: i });
        authorityChanges.push({ instruction: i, kind: "Assign", account: f.account!, newAuthority: f.newOwner! });
        break;
      case `${PROGRAMS.TOKEN}:Transfer`:
      case `${PROGRAMS.TOKEN}:TransferChecked`:
        transfers.push({ instruction: i, asset: "TOKEN", amountAtomic: f.amount!, from: f.source!, to: f.destination!, authority: f.authority!, mint: f.mint });
        if (f.authority === o.wallet && !own.has(f.destination!)) findings.push({ severity: "warn", code: "TOKEN_TRANSFER_EXTERNAL", message: `Instruction ${i} moves ${f.amount} atomic tokens you control to ${f.destination}`, instruction: i });
        break;
      case `${PROGRAMS.TOKEN}:Approve`:
      case `${PROGRAMS.TOKEN}:ApproveChecked`:
        authorityChanges.push({ instruction: i, kind: d.kind, account: f.source!, newAuthority: f.delegate! });
        if (f.owner === o.wallet) findings.push({ severity: "block", code: "APPROVE_DELEGATE", message: `Instruction ${i} approves ${f.delegate} to spend ${f.amount} of your tokens`, instruction: i });
        break;
      case `${PROGRAMS.TOKEN}:SetAuthority`:
        authorityChanges.push({ instruction: i, kind: "SetAuthority", account: f.account!, newAuthority: f.newAuthority === "none" ? null : f.newAuthority! });
        findings.push({ severity: "block", code: "SET_AUTHORITY", message: `Instruction ${i} changes the authority of ${f.account} to ${f.newAuthority}`, instruction: i });
        break;
      case `${PROGRAMS.TOKEN}:CloseAccount`:
        authorityChanges.push({ instruction: i, kind: "CloseAccount", account: f.account!, newAuthority: null });
        if (f.owner === o.wallet && f.destination !== o.wallet) findings.push({ severity: "block", code: "CLOSE_TO_OTHER", message: `Instruction ${i} closes your token account and sends its rent to ${f.destination}`, instruction: i });
        break;
      case `${PROGRAMS.TOKEN}:InitializeAccount3`:
      case `${PROGRAMS.TOKEN}:InitializeAccount`:
        if (own.has(f.account!) && f.owner !== o.wallet) findings.push({ severity: "block", code: "ATA_FOREIGN_OWNER", message: `Instruction ${i} initializes your token account with owner ${f.owner}`, instruction: i });
        break;
      case `${PROGRAMS.ASSOCIATED_TOKEN}:CreateATA`:
      case `${PROGRAMS.ASSOCIATED_TOKEN}:CreateATAIdempotent`:
        if (f.owner !== o.wallet) findings.push({ severity: "warn", code: "ATA_FOR_OTHER", message: `Instruction ${i} pays rent to create a token account owned by ${f.owner}`, instruction: i });
        break;
      case `${ALT_PROGRAM_ID}:CreateLookupTable`: {
        // A user lookup table (e.g. Kamino's obligation LUT). Allowed only when the wallet is both authority and payer and the
        // table address is the canonical PDA of (authority, recent_slot, bump) so the instruction cannot create/overwrite anything else.
        const slot = BigInt(f.recentSlot!);
        const slotLe = Buffer.alloc(8);
        slotLe.writeBigUInt64LE(slot);
        let pda: string | null = null;
        try { pda = PublicKey.createProgramAddressSync([new PublicKey(f.authority!).toBuffer(), slotLe, Buffer.from([Number(f.bump)])], new PublicKey(ALT_PROGRAM_ID)).toBase58(); } catch { pda = null; }
        if (f.authority !== o.wallet || f.payer !== o.wallet) findings.push({ severity: "block", code: "ALT_CREATE_FOREIGN", message: `Instruction ${i} creates a lookup table whose authority (${f.authority}) or payer (${f.payer}) is not your wallet`, instruction: i });
        else if (pda !== f.table) findings.push({ severity: "block", code: "ALT_CREATE_ADDRESS", message: `Instruction ${i} creates lookup table ${f.table}, which is not the canonical address derived from your wallet and slot ${f.recentSlot}`, instruction: i });
        else findings.push({ severity: "info", code: "ALT_USER_CREATE", message: `Instruction ${i} creates a lookup table owned by your wallet (${f.table}); rent is paid by your wallet`, instruction: i });
        break;
      }
      case `${ALT_PROGRAM_ID}:ExtendLookupTable`: {
        const n = Number(f.addresses);
        const rentLamports = BigInt(n) * 32n * 6960n; // rent-exempt minimum is 6,960 lamports per byte; 32 bytes per added address
        if (f.authority !== o.wallet) findings.push({ severity: "block", code: "ALT_EXTEND_FOREIGN", message: `Instruction ${i} extends lookup table ${f.table} with authority ${f.authority}, which is not your wallet`, instruction: i });
        else if (f.payer !== "none" && f.payer !== o.wallet) findings.push({ severity: "block", code: "ALT_EXTEND_PAYER", message: `Instruction ${i} extends a lookup table with payer ${f.payer}, which is not your wallet`, instruction: i });
        else if (!Number.isSafeInteger(n) || n < 1 || n > ALT_MAX_EXTEND_ADDRESSES || Number(f.dataBytes) !== 12 + 32 * n) findings.push({ severity: "block", code: "ALT_EXTEND_SIZE", message: `Instruction ${i} adds ${f.addresses} addresses to a lookup table (policy: 1 to ${ALT_MAX_EXTEND_ADDRESSES}, and the data length must match)`, instruction: i });
        else findings.push({ severity: "info", code: "ALT_USER_EXTEND", message: `Instruction ${i} adds ${n} addresses to lookup table ${f.table} that your wallet controls (extra rent about ${rentLamports} lamports at most)`, instruction: i });
        break;
      }
      case `${ALT_PROGRAM_ID}:FreezeLookupTable`:
      case `${ALT_PROGRAM_ID}:DeactivateLookupTable`:
        if (f.authority !== o.wallet) findings.push({ severity: "block", code: "ALT_ADMIN_FOREIGN", message: `Instruction ${i} (${d.kind}) is authorised by ${f.authority}, not your wallet`, instruction: i });
        else findings.push({ severity: "warn", code: "ALT_ADMIN", message: `Instruction ${i} ${d.kind === "FreezeLookupTable" ? "freezes" : "deactivates"} lookup table ${f.table}`, instruction: i });
        break;
      case `${ALT_PROGRAM_ID}:CloseLookupTable`:
        if (f.authority !== o.wallet || f.recipient !== o.wallet) findings.push({ severity: "block", code: "ALT_CLOSE_TO_OTHER", message: `Instruction ${i} closes lookup table ${f.table} and sends its rent to ${f.recipient}`, instruction: i });
        else findings.push({ severity: "info", code: "ALT_CLOSE", message: `Instruction ${i} closes your lookup table ${f.table} and returns its rent to your wallet`, instruction: i });
        break;
      default:
        if (d.program === "Unrecognized program" || (programId === ALT_PROGRAM_ID && d.kind.startsWith("LookupTable#"))) findings.push({ severity: "block", code: "UNKNOWN_PROGRAM", message: `Instruction ${i} invokes unrecognized program ${programId}`, instruction: i });
    }
  });

  const lookupTables = tx.message.addressTableLookups.map((l) => {
    const t = o.tables.get(l.accountKey.toBase58());
    return { address: l.accountKey.toBase58(), verified: !!t && t.owner === ALT_PROGRAM, frozen: !!t && t.authority === null, entriesUsed: l.writableIndexes.length + l.readonlyIndexes.length };
  });
  for (const lt of lookupTables) if (lt.verified && !lt.frozen) findings.push({ severity: "info", code: "ALT_MUTABLE", message: `Lookup table ${lt.address} still has an authority (it can be extended, existing entries cannot change)` });

  const writableSignerAccounts = accounts.filter((a) => a.signer && a.writable).map((a) => a.pubkey);
  return {
    ok: !findings.some((f) => f.severity === "block"),
    feePayer,
    signers,
    accounts,
    instructions,
    lookupTables,
    writableSignerAccounts,
    transfers,
    authorityChanges,
    findings,
    messageHash: await messageHashOf(tx),
  };
}
