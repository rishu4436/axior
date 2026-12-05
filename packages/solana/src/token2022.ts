import { PublicKey } from "@solana/web3.js";

/** Token-2022 mint decoding: base mint (82 bytes), account type at 165, TLV extensions from 166. */
export const EXTENSION_NAMES: Record<number, string> = {
  1: "TransferFeeConfig", 3: "MintCloseAuthority", 4: "ConfidentialTransferMint", 6: "DefaultAccountState", 9: "NonTransferable",
  10: "InterestBearingConfig", 12: "PermanentDelegate", 14: "TransferHook", 16: "ConfidentialTransferFeeConfig", 18: "MetadataPointer",
  19: "TokenMetadata", 20: "GroupPointer", 21: "TokenGroup", 22: "GroupMemberPointer", 23: "TokenGroupMember", 24: "ConfidentialMintBurn",
  25: "ScaledUiAmount", 26: "Pausable",
};

export interface MintInfo {
  mintAuthority: string | null;
  supply: string;
  decimals: number;
  freezeAuthority: string | null;
  extensions: string[];
  permanentDelegate: string | null;
  scaledUiAmount: { authority: string | null; multiplier: number; newMultiplier: number; newMultiplierEffectiveTimestamp: number } | null;
  pausable: { authority: string | null; paused: boolean } | null;
  metadata: { updateAuthority: string | null; name: string; symbol: string; uri: string; additional: [string, string][] } | null;
  transferHookProgram: string | null;
  defaultAccountState: number | null;
  /** TransferFeeConfig (type 1): fee authority and the older/newer fee schedules (newer applies from `newerEpoch`). */
  transferFee: { authority: string | null; withdrawAuthority: string | null; withheldAmount: string; olderEpoch: string; olderMaxFee: string; olderBps: number; newerEpoch: string; newerMaxFee: string; newerBps: number } | null;
  /** MintCloseAuthority (type 3). */
  closeAuthority: string | null;
  nonTransferable: boolean;
  interestBearing: { authority: string | null; currentRateBps: number } | null;
}

const pk = (b: Uint8Array) => new PublicKey(b).toBase58();
const optPk = (b: Uint8Array) => (b.every((x) => x === 0) ? null : pk(b));

export function decodeMint(data: Uint8Array): MintInfo {
  if (data.length < 82) throw new Error("not a mint");
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const hasMintAuth = v.getUint32(0, true) === 1;
  const info: MintInfo = {
    mintAuthority: hasMintAuth ? pk(data.subarray(4, 36)) : null,
    supply: v.getBigUint64(36, true).toString(),
    decimals: data[44]!,
    freezeAuthority: v.getUint32(46, true) === 1 ? pk(data.subarray(50, 82)) : null,
    extensions: [], permanentDelegate: null, scaledUiAmount: null, pausable: null, metadata: null, transferHookProgram: null, defaultAccountState: null,
    transferFee: null, closeAuthority: null, nonTransferable: false, interestBearing: null,
  };
  if (data.length <= 166 || data[165] !== 1) return info;
  let o = 166;
  while (o + 4 <= data.length) {
    const type = v.getUint16(o, true), len = v.getUint16(o + 2, true);
    o += 4;
    if (type === 0) break;
    const d = data.subarray(o, o + len);
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    info.extensions.push(EXTENSION_NAMES[type] ?? `Extension${type}`);
    if (type === 12) info.permanentDelegate = optPk(d.subarray(0, 32));
    if (type === 14) info.transferHookProgram = optPk(d.subarray(32, 64));
    if (type === 6) info.defaultAccountState = d[0]!;
    if (type === 1 && len >= 108) info.transferFee = {
      authority: optPk(d.subarray(0, 32)), withdrawAuthority: optPk(d.subarray(32, 64)), withheldAmount: dv.getBigUint64(64, true).toString(),
      olderEpoch: dv.getBigUint64(72, true).toString(), olderMaxFee: dv.getBigUint64(80, true).toString(), olderBps: dv.getUint16(88, true),
      newerEpoch: dv.getBigUint64(90, true).toString(), newerMaxFee: dv.getBigUint64(98, true).toString(), newerBps: dv.getUint16(106, true),
    };
    if (type === 3) info.closeAuthority = optPk(d.subarray(0, 32));
    if (type === 9) info.nonTransferable = true;
    if (type === 10 && len >= 52) info.interestBearing = { authority: optPk(d.subarray(0, 32)), currentRateBps: dv.getInt16(50, true) };
    if (type === 25) info.scaledUiAmount = { authority: optPk(d.subarray(0, 32)), multiplier: dv.getFloat64(32, true), newMultiplierEffectiveTimestamp: Number(dv.getBigInt64(40, true)), newMultiplier: dv.getFloat64(48, true) };
    if (type === 26) info.pausable = { authority: optPk(d.subarray(0, 32)), paused: d[32] === 1 };
    if (type === 19) {
      let p = 64;
      const str = () => { const n = dv.getUint32(p, true); p += 4; const s = new TextDecoder().decode(d.subarray(p, p + n)); p += n; return s; };
      const name = str(), symbol = str(), uri = str();
      const add: [string, string][] = [];
      const n = dv.getUint32(p, true); p += 4;
      for (let i = 0; i < n && p < d.length; i++) add.push([str(), str()]);
      info.metadata = { updateAuthority: optPk(d.subarray(0, 32)), name, symbol, uri, additional: add };
    }
    o += len;
  }
  return info;
}

/** UI amount under ScaledUiAmount = raw / 10^decimals × multiplier. */
export function scaledUiAmount(raw: bigint, decimals: number, multiplier: number): number {
  return (Number(raw) / 10 ** decimals) * multiplier;
}
