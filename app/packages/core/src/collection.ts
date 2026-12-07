// Collection configuration and the on-chain reads that do not depend on a phrase.

import { collectionAbi } from "./abi.ts";
import { CoreError } from "./errors.ts";
import { flag, hex32, normalizeAddress, toBig, word, wordAddr, wordInt, ZERO32, type Address, type Hex, type IntLike } from "./hex.ts";
import { readAll, viewCall, type BatchReader, type ReadCall } from "./reader.ts";
import { receivableProblem, type OwnedKey, type Where } from "./wots.ts";

/** Deployment facts the core needs. Addresses are normalised (lowercase) by `makeConfig`. */
export interface CoreConfig {
  chainId: bigint;
  collection: Address;
  vault?: Address;
  bmap?: Address;
  punks?: Address;
  multicall?: Address;
}

export function makeConfig(c: { chainId: IntLike; collection: string; vault?: string; bmap?: string; punks?: string; multicall?: string }): CoreConfig {
  return {
    chainId: toBig(c.chainId),
    collection: normalizeAddress(c.collection),
    ...(c.vault ? { vault: normalizeAddress(c.vault) } : {}),
    ...(c.bmap ? { bmap: normalizeAddress(c.bmap) } : {}),
    ...(c.punks ? { punks: normalizeAddress(c.punks) } : {}),
    ...(c.multicall ? { multicall: normalizeAddress(c.multicall) } : {}),
  };
}

export const whereOf = (cfg: CoreConfig): Where => ({ chainId: cfg.chainId, collection: cfg.collection });

/** an encoded call to the collection */
export const col = (cfg: CoreConfig, functionName: string, args: readonly unknown[] = []): ReadCall => viewCall(cfg.collection, collectionAbi, functionName, args);

export interface Listing {
  payee: Address;
  price: bigint;
}

export interface StandingBid {
  bidder: Address;
  amount: bigint;
  key: Hex;
  time: bigint;
  /** false when the bid's key can no longer receive the piece: the bid is dead, sets no bar and cannot be accepted */
  acceptable: boolean;
}

/** what the chain says about a piece, plus, when read with a phrase, the key of the phrase that holds it */
export interface PieceState {
  id: number;
  key: Hex;
  /** signingContext(id): the context of the current key */
  ctx: Hex;
  listing: Listing | null;
  bid: StandingBid | null;
  own: OwnedKey | null;
}

/**
 * Reads several pieces in two batches (keyOf, signingContext, listings, bids, then canReceive of the
 * standing bids' keys). Returns an array aligned on `ids`, null for a piece that does not exist.
 * `own` is left null: see Session.readPieces for ownership.
 */
export async function readPieceStates(reader: BatchReader, cfg: CoreConfig, ids: readonly number[]): Promise<(PieceState | null)[]> {
  if (!ids.length) return [];
  const res = await readAll(reader, ids.flatMap((id) => [col(cfg, "keyOf", [BigInt(id)]), col(cfg, "signingContext", [BigInt(id)]), col(cfg, "listings", [BigInt(id)]), col(cfg, "bids", [BigInt(id)])]));
  const list = ids.map((id, i): PieceState | null => {
    const [key, ctx, l, b] = res.slice(4 * i, 4 * i + 4) as [Hex, Hex, Hex, Hex];
    if (word(key, 0) === ZERO32) return null;
    return {
      id,
      key: word(key, 0),
      ctx: word(ctx, 0),
      listing: wordInt(l, 1) > 0n ? { payee: wordAddr(l, 0), price: wordInt(l, 1) } : null,
      bid: wordInt(b, 1) > 0n ? { bidder: wordAddr(b, 0), amount: wordInt(b, 1), key: word(b, 2), time: wordInt(b, 3), acceptable: false } : null,
      own: null,
    };
  });
  const withBid = list.filter((p): p is PieceState => !!p && !!p.bid);
  const can = await readAll(reader, withBid.map((p) => col(cfg, "canReceive", [BigInt(p.id), p.bid!.key])));
  withBid.forEach((p, i) => {
    p.bid!.acceptable = flag(can[i]!);
  });
  return list;
}

/**
 * Audit F4: never sign towards a key the contract would refuse. Asks the contract itself
 * (canReceive) whether the destination or next key can receive the piece, however it was obtained.
 * Returns the current key. Throws ZERO_KEY, CURRENT_KEY or USED_KEY.
 */
export async function assertReceivable(reader: BatchReader, cfg: CoreConfig, id: number, key: string): Promise<Hex> {
  const [current, can] = await readAll(reader, [col(cfg, "keyOf", [BigInt(id)]), col(cfg, "canReceive", [BigInt(id), hex32(key)])]);
  const cur = word(current!, 0);
  const problem = receivableProblem({ key, currentKey: cur, usedOnChain: !flag(can!) });
  if (problem === "ZERO_KEY") throw new CoreError("ZERO_KEY", "The destination key is zero. Nothing was signed.");
  if (problem === "CURRENT_KEY") throw new CoreError("CURRENT_KEY", "The destination key already holds the piece. Nothing was signed.");
  if (problem) throw new CoreError("USED_KEY", "The destination key was already used on this piece, the contract would refuse it. Nothing was signed. Ask for a new receiving code.");
  return cur;
}

/**
 * Before signing, the same reads are made again through the wallet when the app normally reads
 * through a node: a lying node about the current key would make the user sign a useless message and
 * burn the key. Both sources must describe the same piece. Pass `walletReader` = null when the app
 * already reads through the wallet (nothing to cross-check), as the old page did.
 */
export async function crossCheck(walletReader: BatchReader | null | undefined, cfg: CoreConfig, piece: { id: number; key: Hex; ctx: Hex }, destKey: string): Promise<void> {
  if (!walletReader) return;
  let current: Hex;
  let ctx: Hex;
  try {
    current = await assertReceivable(walletReader, cfg, piece.id, destKey);
    ctx = word((await readAll(walletReader, [col(cfg, "signingContext", [BigInt(piece.id)])]))[0]!, 0);
  } catch (e) {
    throw new CoreError("CROSS_CHECK_FAILED", "The wallet does not confirm the piece state read from the node. Nothing was signed.", { cause: e });
  }
  if (current !== piece.key || ctx !== piece.ctx) {
    throw new CoreError("CROSS_CHECK_MISMATCH", "The node and the wallet do not describe the same piece. Nothing was signed. Wait a minute and try again.");
  }
}

/** a single uint256 view of the collection */
export async function readUint(reader: BatchReader, cfg: CoreConfig, functionName: string, args: readonly unknown[] = []): Promise<bigint> {
  return wordInt((await readAll(reader, [col(cfg, functionName, args)]))[0]!, 0);
}

/** what the contract holds for `account` (sales and refunded bids) */
export function readPendingWithdrawal(reader: BatchReader, cfg: CoreConfig, account: string): Promise<bigint> {
  return readUint(reader, cfg, "pendingWithdrawals", [normalizeAddress(account)]);
}
