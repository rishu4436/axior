import { PublicKey } from "@solana/web3.js";

/**
 * Pyth on Solana (pull oracle, sponsored push feeds). Public on-chain accounts, readable through any RPC.
 * Account = PDA(["shard u16 LE", feed_id(32)], Pyth Push Oracle). Owner: Pyth Solana Receiver.
 * Layout (PriceUpdateV2, 134 bytes when fully verified):
 *   8 discriminator | 32 write_authority | verification_level (u8 tag; 0 = Partial{u8}, 1 = Full)
 *   | feed_id 32 | price i64 | conf u64 | exponent i32 | publish_time i64 | prev_publish_time i64 | ema_price i64 | ema_conf u64 | posted_slot u64
 */
export const PYTH_PUSH_ORACLE = "pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT";
export const PYTH_RECEIVER = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ";

export function pythPushFeedAccount(feedIdHex: string, shard = 0): string {
  const id = feedIdHex.replace(/^0x/, "");
  if (!/^[0-9a-f]{64}$/i.test(id)) throw new Error("feed id must be 32 bytes hex");
  const s = new Uint8Array(2);
  s[0] = shard & 0xff;
  s[1] = (shard >> 8) & 0xff;
  return PublicKey.findProgramAddressSync([s, hexToBytes(id)], new PublicKey(PYTH_PUSH_ORACLE))[0].toBase58();
}

export interface PythPrice { feedId: string; price: number; conf: number; exponent: number; priceRaw: string; publishTime: number; emaPrice: number; postedSlot: string; verification: "Full" | "Partial" }

export function decodePriceUpdateV2(owner: string, data: Uint8Array): PythPrice {
  if (owner !== PYTH_RECEIVER) throw new Error(`Not a Pyth price update account (owner ${owner})`);
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let o = 8 + 32;
  const tag = data[o]!;
  o += tag === 0 ? 2 : 1;
  const feedId = bytesToHex(data.subarray(o, o + 32));
  o += 32;
  const price = v.getBigInt64(o, true); o += 8;
  const conf = v.getBigUint64(o, true); o += 8;
  const exponent = v.getInt32(o, true); o += 4;
  const publishTime = Number(v.getBigInt64(o, true)); o += 8;
  o += 8; // prev_publish_time
  const ema = v.getBigInt64(o, true); o += 8;
  o += 8; // ema_conf
  const postedSlot = v.getBigUint64(o, true);
  const scale = 10 ** exponent;
  return { feedId, price: Number(price) * scale, conf: Number(conf) * scale, exponent, priceRaw: price.toString(), publishTime, emaPrice: Number(ema) * scale, postedSlot: postedSlot.toString(), verification: tag === 1 ? "Full" : "Partial" };
}

const hexToBytes = (h: string) => Uint8Array.from(h.match(/../g)!.map((b) => parseInt(b, 16)));
const bytesToHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
