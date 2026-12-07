// Live figures, BuyMeAPunk claims and the vault's punk purchases. Port of refreshLive, refreshBmap,
// readOffers, punkLine and scanPunks of the first single-file page (reads only; no DOM).

import { erc721Abi, PUNKS_ADDRESS, punksAbi, vaultAbi } from "./abi.ts";
import { col, type CoreConfig } from "./collection.ts";
import { CoreError } from "./errors.ts";
import { flag, normalizeAddress, wordAddr, wordInt, ZERO_ADDRESS, type Address } from "./hex.ts";
import { VAULT_REWARD } from "./price.ts";
import { multicallCalls, readAll, viewCall, type BatchReader } from "./reader.ts";
import type { Abi } from "viem";

const need = <T>(v: T | undefined, what: string): T => {
  if (v === undefined) throw new CoreError("BAD_ADDRESS", `The ${what} address is not configured.`);
  return v;
};

export interface LiveFigures {
  price: bigint;
  publicMinted: bigint;
  publicSupply: bigint;
  mintStart: bigint;
  /** block timestamp of the read, seconds */
  now: number;
  block: number;
  vaultBalance: bigint;
  vaultSpendable: bigint;
  /** punks held by the vault, null if unreadable */
  vaultPunks: number | null;
}

/** everything the page shows without phrase or wallet, in one batch */
export async function readLive(reader: BatchReader, cfg: CoreConfig): Promise<LiveFigures> {
  const vault = need(cfg.vault, "vault");
  const punks = cfg.punks ?? PUNKS_ADDRESS;
  const mc = cfg.multicall;
  const res = await reader([
    col(cfg, "price"), col(cfg, "publicMinted"), col(cfg, "publicSupply"), col(cfg, "mintStart"),
    viewCall(vault, vaultAbi, "spendable"),
    multicallCalls.balance(vault, mc), viewCall(punks, punksAbi as unknown as Abi, "balanceOf", [vault]),
    multicallCalls.timestamp(mc), multicallCalls.blockNumber(mc),
  ]);
  if ([0, 1, 2, 3, 4, 5, 7, 8].some((i) => !res[i] || res[i] === "0x")) throw new CoreError("READ_FAILED", "A chain read failed.");
  const held = res[6] && res[6] !== "0x" ? Number(wordInt(res[6], 0)) : null;
  return {
    price: wordInt(res[0]!, 0), publicMinted: wordInt(res[1]!, 0), publicSupply: wordInt(res[2]!, 0), mintStart: wordInt(res[3]!, 0),
    vaultSpendable: wordInt(res[4]!, 0), vaultBalance: wordInt(res[5]!, 0), vaultPunks: held,
    now: Number(wordInt(res[7]!, 0)), block: Number(wordInt(res[8]!, 0)),
  };
}

/**
 * The BuyMeAPunk ids held by `account` whose free piece is still unclaimed, or [] when the reserve is
 * empty or the account holds none. BuyMeAPunk has no per-holder enumeration: ownerOf is read for
 * every id up to `maxId` (failed reads count as no owner).
 */
export async function claimableBmapIds(reader: BatchReader, cfg: CoreConfig, account: string, maxId: number): Promise<number[]> {
  const bmap = need(cfg.bmap, "BuyMeAPunk");
  const a = normalizeAddress(account);
  const [bal, minted, reserve] = await reader([viewCall(bmap, erc721Abi as unknown as Abi, "balanceOf", [a]), col(cfg, "bmapMinted"), col(cfg, "bmapReserve")]);
  if (!minted || !reserve || wordInt(minted, 0) >= wordInt(reserve, 0)) return [];
  if (bal && bal !== "0x" && wordInt(bal, 0) === 0n) return []; // unreadable balance: look anyway
  const ids = Array.from({ length: maxId + 1 }, (_, i) => i);
  const owners = await reader(ids.map((i) => viewCall(bmap, erc721Abi as unknown as Abi, "ownerOf", [BigInt(i)])));
  const mine = ids.filter((i) => {
    const o = owners[i];
    return !!o && o.length >= 66 && wordAddr(o, 0) === a;
  });
  if (!mine.length) return [];
  const claimed = await readAll(reader, mine.map((i) => col(cfg, "bmapClaimed", [BigInt(i)])));
  return mine.filter((_, k) => !flag(claimed[k]!));
}

// ───────────────────────── vault and punks ─────────────────────────

export interface PunkOffer {
  index: number;
  forSale: boolean;
  seller: Address;
  price: bigint;
  onlySellTo: Address;
  owner: Address | null;
}

export type PunkStatus = "owned-by-vault" | "not-for-sale" | "private-sale" | "unaffordable" | "buyable";

/** what the vault can do about an offer; "unaffordable" comes with the missing amount (reward included) */
export function punkStatus(o: PunkOffer, spendable: bigint, vault: string): { status: PunkStatus; missing: bigint } {
  const v = normalizeAddress(vault);
  if (o.owner === v) return { status: "owned-by-vault", missing: 0n };
  if (!o.forSale) return { status: "not-for-sale", missing: 0n };
  if (o.onlySellTo !== ZERO_ADDRESS) return { status: "private-sale", missing: 0n };
  if (o.price + VAULT_REWARD > spendable) return { status: "unaffordable", missing: o.price + VAULT_REWARD - spendable };
  return { status: "buyable", missing: 0n };
}

function decodeOffer(raw: string, index: number): PunkOffer {
  return { index, forSale: wordInt(raw, 0) === 1n, seller: wordAddr(raw, 2), price: wordInt(raw, 3), onlySellTo: wordAddr(raw, 4), owner: null };
}

/** offers and current owners of some punks */
export async function readPunkOffers(reader: BatchReader, cfg: CoreConfig, indexes: readonly number[]): Promise<PunkOffer[]> {
  const punks = cfg.punks ?? PUNKS_ADDRESS;
  const abi = punksAbi as unknown as Abi;
  const res = await readAll(reader, indexes.flatMap((i) => [viewCall(punks, abi, "punksOfferedForSale", [BigInt(i)]), viewCall(punks, abi, "punkIndexToAddress", [BigInt(i)])]));
  return indexes.map((i, k) => ({ ...decodeOffer(res[2 * k]!, i), owner: wordAddr(res[2 * k + 1]!, 0) }));
}

/**
 * All public punk offers, cheapest first (ties by index): offers reserved to a buyer, by the vault
 * or without seller are dropped. Reads the 10,000 offers in batches of `batch`. The caller should then
 * re-read the cheapest with readPunkOffers and keep those whose owner is still the seller.
 */
export async function scanPunkOffers(reader: BatchReader, cfg: CoreConfig, opts: { batch?: number; onProgress?: (done: number, total: number) => void } = {}): Promise<PunkOffer[]> {
  const vault = need(cfg.vault, "vault");
  const punks = cfg.punks ?? PUNKS_ADDRESS;
  const abi = punksAbi as unknown as Abi;
  const batch = opts.batch ?? 1000;
  const offers: PunkOffer[] = [];
  for (let start = 0; start < 10000; start += batch) {
    opts.onProgress?.(start, 10000);
    const ids = Array.from({ length: Math.min(batch, 10000 - start) }, (_, i) => start + i);
    const res = await readAll(reader, ids.map((i) => viewCall(punks, abi, "punksOfferedForSale", [BigInt(i)])));
    ids.forEach((i, k) => {
      const o = decodeOffer(res[k]!, i);
      if (o.forSale && o.onlySellTo === ZERO_ADDRESS && o.seller !== vault && o.seller !== ZERO_ADDRESS) offers.push(o);
    });
  }
  opts.onProgress?.(10000, 10000);
  return offers.sort((a, b) => (a.price < b.price ? -1 : a.price > b.price ? 1 : a.index - b.index));
}

/** of these offers, re-read, those still valid (public, seller still owns the punk, not the vault's), cheapest first */
export async function liveCheapestOffers(reader: BatchReader, cfg: CoreConfig, offers: readonly PunkOffer[], count = 20): Promise<PunkOffer[]> {
  const vault = need(cfg.vault, "vault");
  const fresh = await readPunkOffers(reader, cfg, offers.slice(0, count).map((o) => o.index));
  return fresh
    .filter((o) => o.forSale && o.onlySellTo === ZERO_ADDRESS && o.owner === o.seller && o.owner !== vault)
    .sort((a, b) => (a.price < b.price ? -1 : a.price > b.price ? 1 : a.index - b.index));
}
