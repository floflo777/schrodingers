// Calldata of every state-changing call of the collection and the vault, encoded with viem from the
// ABIs in app/shared. Inputs are validated here first (bytes32, addresses with EIP-55 check, uint96
// bounds, 67-element signatures) so that bad input fails with a CoreError, never with a silently
// different encoding.

import { encodeFunctionData } from "viem";
import { collectionAbi, vaultAbi } from "./abi.ts";
import { CoreError } from "./errors.ts";
import { hex32, MAX_U96, normalizeAddress, toBig, type Address, type Hex, type IntLike } from "./hex.ts";
import { CHAINS } from "./wots.ts";

/** A transaction to hand to a wallet. `value` is in wei. */
export interface TxRequest {
  to: Address;
  data: Hex;
  value: bigint;
  /** optional gas limit, for calls whose cost depends on state that can change before inclusion */
  gas?: bigint;
}

function uint(v: IntLike, max: bigint = (1n << 256n) - 1n): bigint {
  const n = toBig(v);
  if (n < 0n || n > max) throw new CoreError("BAD_INT", "Integer out of range.");
  return n;
}

function sigWords(sig: readonly string[]): Hex[] {
  if (!Array.isArray(sig) || sig.length !== CHAINS) throw new CoreError("BAD_SIGNATURE", "A 67-element signature was expected.");
  return sig.map((s) => hex32(s));
}

const enc = (functionName: string, args: readonly unknown[]): Hex => encodeFunctionData({ abi: collectionAbi, functionName, args });

export const calldata = {
  mint: (key: string): Hex => enc("mint", [hex32(key)]),
  claimBmap: (bmapId: IntLike, key: string): Hex => enc("claimBmap", [uint(bmapId), hex32(key)]),
  claimFounder: (slot: IntLike, key: string, proof: readonly string[]): Hex => enc("claimFounder", [uint(slot), hex32(key), proof.map((p) => hex32(p))]),
  transfer: (id: IntLike, newKey: string, sig: readonly string[]): Hex => enc("transfer", [uint(id), hex32(newKey), sigWords(sig)]),
  list: (id: IntLike, price: IntLike, payee: string, nextKey: string, sig: readonly string[]): Hex =>
    enc("list", [uint(id), uint(price, MAX_U96), normalizeAddress(payee), hex32(nextKey), sigWords(sig)]),
  acceptBid: (id: IntLike, minPrice: IntLike, payee: string, nextKey: string, sig: readonly string[]): Hex =>
    enc("acceptBid", [uint(id), uint(minPrice, MAX_U96), normalizeAddress(payee), hex32(nextKey), sigWords(sig)]),
  buy: (id: IntLike, key: string): Hex => enc("buy", [uint(id), hex32(key)]),
  bid: (id: IntLike, key: string): Hex => enc("bid", [uint(id), hex32(key)]),
  withdrawBid: (id: IntLike): Hex => enc("withdrawBid", [uint(id)]),
  withdraw: (): Hex => enc("withdraw", []),
  /** PunkVault.buy: `maxPrice` is the most the caller accepts to see paid (the price shown) */
  vaultBuy: (punkIndex: IntLike, maxPrice: IntLike): Hex =>
    encodeFunctionData({ abi: vaultAbi, functionName: "buy", args: [uint(punkIndex), uint(maxPrice)] }),
};

/** Transactions with their destination and value, for the calls that need no signature. */
export const txs = {
  mint: (collection: string, key: string, maxValue: bigint): TxRequest => ({ to: normalizeAddress(collection), data: calldata.mint(key), value: maxValue }),
  claimBmap: (collection: string, bmapId: IntLike, key: string): TxRequest => ({ to: normalizeAddress(collection), data: calldata.claimBmap(bmapId, key), value: 0n }),
  claimFounder: (collection: string, slot: IntLike, key: string, proof: readonly string[]): TxRequest =>
    ({ to: normalizeAddress(collection), data: calldata.claimFounder(slot, key, proof), value: 0n }),
  buy: (collection: string, id: IntLike, key: string, price: bigint): TxRequest => ({ to: normalizeAddress(collection), data: calldata.buy(id, key), value: price }),
  bid: (collection: string, id: IntLike, key: string, amount: bigint): TxRequest => ({ to: normalizeAddress(collection), data: calldata.bid(id, key), value: amount }),
  withdrawBid: (collection: string, id: IntLike): TxRequest => ({ to: normalizeAddress(collection), data: calldata.withdrawBid(id), value: 0n }),
  withdraw: (collection: string): TxRequest => ({ to: normalizeAddress(collection), data: calldata.withdraw(), value: 0n }),
  vaultBuy: (vault: string, punkIndex: IntLike, maxPrice: IntLike): TxRequest => ({ to: normalizeAddress(vault), data: calldata.vaultBuy(punkIndex, maxPrice), value: 0n }),
};
