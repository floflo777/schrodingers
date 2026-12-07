// The small slice of ABI coding the indexer needs, hand-written to keep the service dependency-free.
// Event topics and function selectors are keccak256 hashes computed once (`cast keccak` / `cast sig`)
// and checked against app/shared/*.abi.json by test/unit.test.ts, so a contract change cannot drift silently.

import type { Hex } from "../../../shared/api.ts";
export type { Hex };

/** topic0 of every event the indexer reads */
export const TOPIC = {
  Minted: "0xab1a71c9cc8f352f42fd77d42bce15cc7dfb21f728a7be9b8d8297eda859a1e4",        // Minted(uint256,bytes32,uint256,bytes32,uint8)
  Moved: "0xb9f4455e0a9cf3a62073ea04cf75dacb3bd62a1d929b32d27aaf8caf0e2904a2",         // Moved(uint256,bytes32,bytes32)
  Listed: "0xb4e5606a376800f822ae7ce93010dddb4ebd38ca6db1bdbc2d0a1de90c9079e4",        // Listed(uint256,uint256,address)
  Sold: "0xfa938ecc78ab1c72e0bd68d5de3a4fa543e48a9aec31dd624137650e3a982576",          // Sold(uint256,uint256,bytes32)
  BidPlaced: "0x85c60bdbdd0636ff1db6287da3f1bebc392d5d97e78c91d9fc1c49610a6b0f49",     // BidPlaced(uint256,address,uint256,bytes32)
  BidWithdrawn: "0x8f8619524e8d462cead34604bd2247ede24175801481e4d0b8059ac8aa41c301",  // BidWithdrawn(uint256,address,uint256)
  RendererSet: "0x869c6ebc45b752b03abf2550b2114eed8d11ba3a40ea9da00d3ef99fd004af72",   // RendererSet(address)
  PunkBought: "0x63bd31463146b6991ec577033f18adbc096d2f647b456c33a67aa80a35d6f199",    // PunkBought(uint256,uint256,address)
} as const;

/** 4-byte selectors of the view functions read through Multicall3 */
export const SEL = {
  MAX_SUPPLY: "0x32cb6b0c",
  MAX_PRICE: "0x01c11d96",
  TARGET_DURATION: "0x3aafe113",
  PACE_PRICE: "0x9dffc3df",
  DOUBLING: "0x91784c34",
  MINT_WINDOW: "0x22ae81af",
  BID_LOCK: "0xe255e2dd",
  bmapReserve: "0x4ba8af0e",
  founderReserve: "0x5d1ae9c1",
  publicSupply: "0x5e84d723",
  mintStart: "0x255e4685",
  totalSupply: "0x18160ddd",
  publicMinted: "0xa4f4f8af",
  bmapMinted: "0x922aec89",
  founderMinted: "0x24659318",
  mintOpen: "0x24bbd049",
  renderer: "0x8ada6b0f",
  seedOf: "0x82829f74",                 // seedOf(uint256)
  spendable: "0xe6f124c2",              // PunkVault.spendable()
  getEthBalance: "0x4d2301cc",          // Multicall3.getEthBalance(address)
  aggregate3: "0x82ad56cb",             // Multicall3.aggregate3((address,bool,bytes)[])
} as const;

// ───────── words ─────────

export const pad32 = (hexNo0x: string): string => hexNo0x.padStart(64, "0");
export const encUint = (v: number | bigint): string => pad32(BigInt(v).toString(16));
export const encAddress = (a: string): string => pad32(a.slice(2).toLowerCase());

/** the i-th 32-byte word of `data` (0x-prefixed hex), as 64 hex chars */
export function wordAt(data: string, i: number): string {
  const start = 2 + 64 * i;
  const w = data.slice(start, start + 64);
  if (w.length !== 64) throw new Error(`ABI decode: word ${i} out of range`);
  return w;
}
export const uintAt = (data: string, i: number): bigint => BigInt("0x" + wordAt(data, i));
export const bytes32At = (data: string, i: number): Hex => `0x${wordAt(data, i)}`;
export const addressAt = (data: string, i: number): Hex => `0x${wordAt(data, i).slice(24)}`;

/** a uint256 that must fit a JS number (ids, timestamps, small counters) */
export function smallUint(v: bigint, what: string): number {
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`${what} out of range: ${v}`);
  return Number(v);
}

export const call0 = (selector: string): Hex => selector as Hex;
export const callUint = (selector: string, v: number | bigint): Hex => `${selector}${encUint(v)}` as Hex;
export const callAddress = (selector: string, a: string): Hex => `${selector}${encAddress(a)}` as Hex;

// ───────── Multicall3.aggregate3 ─────────

export interface Call { target: string; data: Hex }
export interface CallResult { success: boolean; data: Hex }

/** calldata of aggregate3(calls) with allowFailure = true on every call */
export function encodeAggregate3(calls: Call[]): Hex {
  // head: offset to the array, then the array: length, one offset per tuple, the tuples
  const tuples = calls.map((c) => {
    const body = c.data.slice(2);
    const len = body.length / 2;
    const padded = body.padEnd(Math.ceil(len / 32) * 64, "0");
    return encAddress(c.target) + encUint(1) + encUint(96) + encUint(len) + padded;
  });
  let offset = 32 * calls.length;
  const offsets: string[] = [];
  for (const t of tuples) {
    offsets.push(encUint(offset));
    offset += t.length / 2;
  }
  return `${SEL.aggregate3}${encUint(32)}${encUint(calls.length)}${offsets.join("")}${tuples.join("")}` as Hex;
}

/** decodes the (bool success, bytes returnData)[] returned by aggregate3 */
export function decodeAggregate3(ret: Hex): CallResult[] {
  const body = ret.slice(2);
  const word = (byteOffset: number): bigint => BigInt("0x" + body.slice(byteOffset * 2, byteOffset * 2 + 64));
  const arr = Number(word(0));
  const n = Number(word(arr));
  const out: CallResult[] = [];
  for (let i = 0; i < n; i++) {
    const tuple = arr + 32 + Number(word(arr + 32 + 32 * i));
    const success = word(tuple) === 1n;
    const bytesAt = tuple + Number(word(tuple + 32));
    const len = Number(word(bytesAt));
    out.push({ success, data: `0x${body.slice((bytesAt + 32) * 2, (bytesAt + 32 + len) * 2)}` });
  }
  return out;
}
