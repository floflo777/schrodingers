// Bytes, hex strings and fixed-size ABI words. Conventions (same as test/reference/wots.js): bytes32 values and
// addresses are lowercase 0x-prefixed hex strings, integers are bigint (safe integers and decimal or
// hex strings are accepted as input).

import { CoreError } from "./errors.ts";
import { keccak256 } from "./keccak.ts";

export type Hex = `0x${string}`;
export type Address = `0x${string}`;
export type IntLike = bigint | number | string;

export const ZERO32: Hex = `0x${"0".repeat(64)}`;
export const ZERO_ADDRESS: Address = `0x${"0".repeat(40)}`;
export const MAX_U256 = (1n << 256n) - 1n;
export const MAX_U96 = (1n << 96n) - 1n;

const HEX: string[] = [];
for (let i = 0; i < 256; i++) HEX.push(i.toString(16).padStart(2, "0"));

export function bytesToHex(bytes: Uint8Array): Hex {
  let s = "0x";
  for (let i = 0; i < bytes.length; i++) s += HEX[bytes[i]!];
  return s as Hex;
}

export function hexToBytes(hex: string): Uint8Array {
  if (typeof hex !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(hex)) throw new CoreError("BAD_HEX", "Invalid hex string.");
  const out = new Uint8Array((hex.length - 2) / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(2 + 2 * i, 2), 16);
  return out;
}

export function utf8(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function toBig(v: IntLike): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "number" && Number.isSafeInteger(v)) return BigInt(v);
  if (typeof v === "string" && /^(0x[0-9a-fA-F]+|[0-9]+)$/.test(v)) return BigInt(v);
  throw new CoreError("BAD_INT", "Invalid integer.");
}

/** unsigned 32-byte big-endian word, refusing anything above `max` */
export function u256(v: IntLike, max: bigint = MAX_U256): Uint8Array {
  let n = toBig(v);
  if (n < 0n || n > max) throw new CoreError("BAD_INT", "Integer out of range.");
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0 && n > 0n; i--) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

/** exactly 32 bytes, from hex or bytes */
export function b32(value: string | Uint8Array): Uint8Array {
  const b = value instanceof Uint8Array ? value : hexToBytes(value);
  if (b.length !== 32) throw new CoreError("BAD_BYTES32", "A 32-byte value was expected.");
  return b;
}

/** canonical lowercase form of a bytes32 */
export function hex32(value: string | Uint8Array): Hex {
  return bytesToHex(b32(value));
}

/** bigint to a 0x-prefixed 64-digit word */
export function wordHex(n: bigint): Hex {
  return `0x${n.toString(16).padStart(64, "0")}`;
}

export function checksumAddress(address: string): Address {
  const lower = address.toLowerCase().slice(2);
  const h = keccak256(utf8(lower));
  let out = "0x";
  for (let i = 0; i < 40; i++) {
    const nibble = (h[i >> 1]! >> (i % 2 === 0 ? 4 : 0)) & 15;
    out += nibble >= 8 ? lower[i]!.toUpperCase() : lower[i]!;
  }
  return out as Address;
}

/** lowercase address. Refuses a mixed-case address whose EIP-55 checksum is wrong. */
export function normalizeAddress(address: string): Address {
  if (typeof address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(address)) throw new CoreError("BAD_ADDRESS", "Invalid Ethereum address.");
  const lower = address.toLowerCase() as Address;
  const body = address.slice(2);
  if (body !== body.toLowerCase() && body !== body.toUpperCase() && checksumAddress(lower) !== address) {
    throw new CoreError("BAD_ADDRESS", "Invalid Ethereum address (checksum).");
  }
  return lower;
}

/** address left-padded to a 32-byte word */
export function addr(address: string): Uint8Array {
  const out = new Uint8Array(32);
  out.set(hexToBytes(normalizeAddress(address)), 12);
  return out;
}

/** word `i` (0-based) of ABI return data */
export function word(hex: string, i: number): Hex {
  return `0x${hex.slice(2 + 64 * i, 66 + 64 * i)}`;
}
export const wordInt = (hex: string, i: number): bigint => BigInt(word(hex, i));
export const wordAddr = (hex: string, i: number): Address => `0x${word(hex, i).slice(26)}`;
/** a boolean return value: any non-zero first word */
export const flag = (hex: string): boolean => wordInt(hex, 0) !== 0n;

export function keccakHex(data: Uint8Array | string): Hex {
  return bytesToHex(keccak256(typeof data === "string" ? hexToBytes(data) : data));
}
