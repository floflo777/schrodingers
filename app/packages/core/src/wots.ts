// Winternitz one-time signatures (w = 16, 64 message digits + 3 checksum digits, keccak256), port of
// test/reference/wots.js. Reproduces bit for bit the `Signer` reference contract of test/Collection.t.sol and the
// verifier src/WOTS.sol. Also: key contexts, the signed messages of Collection.sol, receiving codes,
// the founder Merkle tree and the key index rule.

import { CoreError } from "./errors.ts";
import { addr, b32, bytesToHex, concat, hex32, keccakHex, MAX_U96, normalizeAddress, toBig, u256, type Hex, type IntLike } from "./hex.ts";
import { keccak256 } from "./keccak.ts";

export const CHAINS = 67;
const STEPS = 15;

/** Where keys live: every context binds the chain id and the collection address. */
export interface Where {
  chainId: IntLike;
  collection: string;
}

// ───────────────────────── contexts ─────────────────────────
// ctx = keccak256(abi.encode(uint256 chainid, address collection, uint256 raw)) where raw is the piece
// id, (1 << 255) | minter address, or (1 << 254) | founder slot. Same values as the contract views
// receivingContext, mintContext and founderContext.

const MINT_CTX = 1n << 255n;
const FOUNDER_CTX = 1n << 254n;

function context(where: Where, raw: bigint): Hex {
  return bytesToHex(keccak256(concat([u256(where.chainId), addr(where.collection), u256(raw)])));
}

/** context of the mint keys of `minter` (public mint and BMAP claims) */
export function mintContext(where: Where, minter: string): Hex {
  return context(where, MINT_CTX | BigInt(normalizeAddress(minter)));
}

/** context of the founder key of `slot` */
export function founderContext(where: Where, slot: IntLike): Hex {
  const s = toBig(slot);
  if (s < 0n || s >= FOUNDER_CTX) throw new CoreError("BAD_INT", "Founder slot out of range.");
  return context(where, FOUNDER_CTX | s);
}

/** context of every new key of a piece: gift recipient, buyer, bidder, next key of the holder */
export function pieceContext(where: Where, id: IntLike): Hex {
  const n = toBig(id);
  if (n < 0n || n >= FOUNDER_CTX) throw new CoreError("BAD_INT", "Piece id out of range.");
  return context(where, n);
}

// ───────────────────────── Winternitz ─────────────────────────

// Scratch buffers: everything below is synchronous, so sharing them is safe.
const SK_BUF = new Uint8Array(128);
const WALK_BUF = new Uint8Array(66);
const TOPS = new Uint8Array(32 * CHAINS);

// sk = keccak256(abi.encodePacked(seed, ctx, uint256 n, uint256 i))
function skBytes(seed: Uint8Array, ctx: Uint8Array, n: Uint8Array, i: number): Uint8Array {
  SK_BUF.set(seed, 0);
  SK_BUF.set(ctx, 32);
  SK_BUF.set(n, 64);
  SK_BUF.fill(0, 96, 127);
  SK_BUF[127] = i;
  return keccak256(SK_BUF);
}

// h = keccak256(abi.encodePacked(h, ctx, uint8(i), uint8(s))) for s from `from` to `to` excluded
function walkBytes(h: Uint8Array, ctx: Uint8Array, i: number, from: number, to: number): Uint8Array {
  const buf = WALK_BUF;
  buf.set(ctx, 32);
  buf[64] = i;
  for (let s = from; s < to; s++) {
    buf.set(h, 0);
    buf[65] = s;
    h = keccak256(buf);
  }
  return h;
}

/** secret chain start i of key n of `seed` in `ctx` */
export function secretKey(seed: string, ctx: string, n: IntLike, i: number): Hex {
  if (!Number.isInteger(i) || i < 0 || i >= 256) throw new CoreError("BAD_INT", "Chain index out of range.");
  return bytesToHex(skBytes(b32(seed), b32(ctx), u256(n), i));
}

/** fingerprint of key number n of a seed in a context: this is what owns a piece */
export function fingerprint(seed: string, ctx: string, n: IntLike): Hex {
  const s = b32(seed);
  const c = b32(ctx);
  const nn = u256(n);
  for (let i = 0; i < CHAINS; i++) TOPS.set(walkBytes(skBytes(s, c, nn, i), c, i, 0, STEPS), 32 * i);
  return bytesToHex(keccak256(TOPS));
}

/** the 64 base-16 digits of the message followed by the 3 checksum digits */
export function digits(message: string): number[] {
  const m = b32(message);
  const d = new Array<number>(CHAINS);
  let c = 0;
  for (let i = 0; i < 64; i++) {
    d[i] = (m[i >> 1]! >> (i % 2 === 0 ? 4 : 0)) & 15;
    c += 15 - d[i]!;
  }
  for (let j = 0; j < 3; j++) d[64 + j] = (c >> (8 - 4 * j)) & 15;
  return d;
}

export type Signature = Hex[];

/**
 * Raw signature, with NO safeguard. A key (seed, ctx, n) must sign ONE message only: two signatures
 * of different messages let anyone forge others. Applications must go through `signOnce`
 * (journal.ts), which keeps the journal; `sign` is exported for tests and tools.
 */
export function sign(seed: string, ctx: string, n: IntLike, message: string): Signature {
  const s = b32(seed);
  const c = b32(ctx);
  const nn = u256(n);
  const d = digits(message);
  const sig = new Array<Hex>(CHAINS);
  for (let i = 0; i < CHAINS; i++) sig[i] = bytesToHex(walkBytes(skBytes(s, c, nn, i), c, i, 0, d[i]!));
  return sig;
}

/** mirror of WOTS.fingerprint: the fingerprint of the key that produced `sig` over `message` in `ctx` */
export function recover(message: string, sig: readonly string[], ctx: string): Hex {
  if (!Array.isArray(sig) || sig.length !== CHAINS) throw new CoreError("BAD_SIGNATURE", "A 67-element signature was expected.");
  const c = b32(ctx);
  const d = digits(message);
  const tops = new Uint8Array(32 * CHAINS);
  for (let i = 0; i < CHAINS; i++) tops.set(walkBytes(b32(sig[i]!), c, i, d[i]!, STEPS), 32 * i);
  return bytesToHex(keccak256(tops));
}

/** true if `sig` is a valid signature of `message` by the key whose fingerprint is `key` in `ctx` */
export function verify(message: string, sig: readonly string[], ctx: string, key: string): boolean {
  try {
    return recover(message, sig, ctx) === hex32(key);
  } catch {
    return false;
  }
}

// ───────────────────────── signed messages ─────────────────────────
// Same abi.encode as Collection.sol. `currentKey` is keyOf(id) when signing.

export interface MessageBase {
  chainId: IntLike;
  collection: string;
  id: IntLike;
  currentKey: string;
}

export function messageTransfer(p: MessageBase & { newKey: string }): Hex {
  return bytesToHex(keccak256(concat([u256(p.chainId), addr(p.collection), u256(p.id), b32(p.currentKey), u256(1), b32(p.newKey)])));
}

export function messageList(p: MessageBase & { price: IntLike; payee: string; nextKey: string }): Hex {
  return bytesToHex(keccak256(concat([
    u256(p.chainId), addr(p.collection), u256(p.id), b32(p.currentKey), u256(2), u256(p.price, MAX_U96), addr(p.payee), b32(p.nextKey),
  ])));
}

export function messageAcceptBid(p: MessageBase & { minPrice: IntLike; payee: string; nextKey: string }): Hex {
  return bytesToHex(keccak256(concat([
    u256(p.chainId), addr(p.collection), u256(p.id), b32(p.currentKey), u256(3), u256(p.minPrice, MAX_U96), addr(p.payee), b32(p.nextKey),
  ])));
}

// ───────────────────────── receiving code ─────────────────────────
// What a recipient hands to the giver: piece id, fingerprint and a checksum bound to the chain and
// the contract. A typo in a bare fingerprint would lose the piece.

function receiveCheck(chainId: IntLike, collection: string, id: IntLike, key: string): string {
  return bytesToHex(keccak256(concat([u256(chainId), addr(collection), u256(id), b32(key)])).subarray(0, 4)).slice(2);
}

export function receiveCode(p: { chainId: IntLike; collection: string; id: IntLike; key: string }): string {
  return `${toBig(p.id)}-${hex32(p.key).slice(2)}-${receiveCheck(p.chainId, p.collection, p.id, p.key)}`;
}

/** Parses a receiving code. Throws BAD_CODE (unreadable) or BAD_CODE_CHECKSUM (typo, or other chain/contract). */
export function parseReceiveCode(code: string, where: Where): { id: bigint; key: Hex } {
  const m = /^\s*([0-9]{1,6})-([0-9a-fA-F]{64})-([0-9a-fA-F]{8})\s*$/.exec(String(code));
  if (!m) throw new CoreError("BAD_CODE", "This receiving code is unreadable.");
  const id = BigInt(m[1]!);
  const key = `0x${m[2]!.toLowerCase()}` as Hex;
  if (receiveCheck(where.chainId, where.collection, id, key) !== m[3]!.toLowerCase()) {
    throw new CoreError("BAD_CODE_CHECKSUM", "This receiving code is wrong, or it was made for another collection.");
  }
  return { id, key };
}

// ───────────────────────── founder reserve: Merkle tree ─────────────────────────
// leaf = keccak256(abi.encodePacked(uint256 slot, bytes32 key)); pairs hashed in ascending order as in
// claimFounder. A node without a sibling moves up unchanged.

export function founderLeaf(slot: IntLike, key: string): Hex {
  return bytesToHex(keccak256(concat([u256(slot), b32(key)])));
}

function hashPair(a: string, b: string): Hex {
  return BigInt(a) < BigInt(b) ? keccakHex(concat([b32(a), b32(b)])) : keccakHex(concat([b32(b), b32(a)]));
}

function merkleLevels(leaves: readonly string[]): Hex[][] {
  if (leaves.length === 0) throw new CoreError("BAD_TREE", "Empty tree.");
  const levels: Hex[][] = [leaves.map((l) => hex32(l))];
  while (levels[levels.length - 1]!.length > 1) {
    const cur = levels[levels.length - 1]!;
    const next: Hex[] = [];
    for (let i = 0; i < cur.length; i += 2) next.push(i + 1 < cur.length ? hashPair(cur[i]!, cur[i + 1]!) : cur[i]!);
    levels.push(next);
  }
  return levels;
}

export function merkleRoot(leaves: readonly string[]): Hex {
  const levels = merkleLevels(leaves);
  return levels[levels.length - 1]![0]!;
}

export function merkleProof(leaves: readonly string[], index: number): Hex[] {
  if (!Number.isInteger(index) || index < 0 || index >= leaves.length) throw new CoreError("BAD_TREE", "Index outside the tree.");
  const levels = merkleLevels(leaves);
  const proof: Hex[] = [];
  for (let l = 0; l < levels.length - 1; l++) {
    const sibling = index ^ 1;
    if (sibling < levels[l]!.length) proof.push(levels[l]![sibling]!);
    index >>= 1;
  }
  return proof;
}

export function merkleVerify(leaf: string, proof: readonly string[], root: string): boolean {
  let node = hex32(leaf);
  for (const s of proof) node = hashPair(node, s);
  return node === hex32(root);
}

/** complete founder tree: keys[slot] is the fingerprint of slot `slot` */
export function founderTree(keys: readonly string[]): { leaves: Hex[]; root: Hex; proof: (slot: number) => Hex[] } {
  const leaves = keys.map((k, slot) => founderLeaf(slot, k));
  return { leaves, root: merkleRoot(leaves), proof: (slot) => merkleProof(leaves, slot) };
}

/** the founder key of a slot: key number 0 of the seed in the slot's founder context */
export function founderKey(seed: string, where: Where, slot: IntLike): Hex {
  return fingerprint(seed, founderContext(where, slot), 0);
}

// ───────────────────────── key index rule ─────────────────────────
// No local state: the chain says which keys have served. `isTaken(fp)` asks the chain.
//   piece context: fp === keyOf(id) || keyUsed(id, fp)   (or simply !canReceive(id, fp))
//   mint context:  mintKeyUsed(ctx, fp)

export const MAX_KEY_INDEX = 4096;

export type Derive = (seed: string, ctx: string, n: number) => Hex;

/** first index n whose fingerprint is not taken: the next key to hand out */
export async function nextKeyIndex(p: {
  seed: string;
  ctx: string;
  isTaken: (fp: Hex) => Promise<boolean> | boolean;
  derive?: Derive;
}): Promise<{ n: number; fingerprint: Hex }> {
  const derive = p.derive ?? fingerprint;
  for (let n = 0; n < MAX_KEY_INDEX; n++) {
    const fp = derive(p.seed, p.ctx, n);
    if (!(await p.isTaken(fp))) return { n, fingerprint: fp };
  }
  throw new CoreError("INDEX_OVERFLOW", "Too many keys already used in this context.");
}

export interface OwnedKey {
  n: number;
  fingerprint: Hex;
}

/**
 * For each piece { id, ctx, currentKey }, finds whether its current key is a key of this seed. For
 * each piece, n = 0, 1, 2… is walked as long as the derived fingerprint is marked as used on chain.
 * `areUsed` receives a batch of { id, ctx, fingerprint } and returns booleans: keyUsed(id, fp) in a
 * piece context, mintKeyUsed(ctx, fp) in a mint context. Returns an array aligned on `pieces`.
 */
export async function findOwnedKeys(p: {
  seed: string;
  pieces: readonly { id: number | null; ctx: string; currentKey: string }[];
  areUsed: (asks: { id: number | null; ctx: string; fingerprint: Hex }[]) => Promise<readonly boolean[]>;
  derive?: Derive;
  tick?: (() => Promise<void>) | null;
}): Promise<(OwnedKey | null)[]> {
  const derive = p.derive ?? fingerprint;
  const out: (OwnedKey | null)[] = new Array(p.pieces.length).fill(null);
  type Pending = { index: number; id: number | null; ctx: string; target: Hex; n: number };
  let pending: Pending[] = p.pieces.map((x, index) => ({ index, id: x.id, ctx: x.ctx, target: hex32(x.currentKey), n: 0 }));
  while (pending.length) {
    const ask: (Pending & { fingerprint: Hex })[] = [];
    for (const q of pending) {
      const fp = derive(p.seed, q.ctx, q.n);
      if (fp === q.target) out[q.index] = { n: q.n, fingerprint: fp };
      else ask.push({ ...q, fingerprint: fp });
      if (p.tick) await p.tick();
    }
    if (!ask.length) break;
    const used = await p.areUsed(ask.map(({ id, ctx, fingerprint: fp }) => ({ id, ctx, fingerprint: fp })));
    pending = ask.filter((q, i) => used[i] === true && q.n + 1 < MAX_KEY_INDEX).map((q) => ({ index: q.index, id: q.id, ctx: q.ctx, target: q.target, n: q.n + 1 }));
  }
  return out;
}

/** the same search for one piece; `isUsed(fp)` asks the chain */
export async function findOwnedKey(p: {
  seed: string;
  ctx: string;
  currentKey: string;
  isUsed: (fp: Hex) => Promise<boolean> | boolean;
  derive?: Derive;
}): Promise<OwnedKey | null> {
  const [found] = await findOwnedKeys({
    seed: p.seed,
    derive: p.derive,
    pieces: [{ id: null, ctx: p.ctx, currentKey: p.currentKey }],
    areUsed: (asks) => Promise.all(asks.map(async (a) => !!(await p.isUsed(a.fingerprint)))),
  });
  return found ?? null;
}

export type ReceivableProblem = "ZERO_KEY" | "CURRENT_KEY" | "USED_KEY";

/**
 * Can this key receive the piece? The contract refuses (and the signature would stay public without
 * ever being executable) a zero key, the current key, or a key already retired on this piece. Must be
 * checked before signing for any destination or next key. A missing read (`usedOnChain` not exactly
 * false) counts as used.
 */
export function receivableProblem(p: { key: string; currentKey: string; usedOnChain: boolean | undefined | null }): ReceivableProblem | null {
  const k = hex32(p.key);
  if (BigInt(k) === 0n) return "ZERO_KEY";
  if (k === hex32(p.currentKey)) return "CURRENT_KEY";
  if (p.usedOnChain !== false) return "USED_KEY";
  return null;
}

