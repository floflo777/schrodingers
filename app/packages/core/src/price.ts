// Mint price, exactly as Collection.price(), and the amounts the page derives from it.

import { CoreError } from "./errors.ts";
import { MAX_U96 } from "./hex.ts";

export const MAX_PRICE = 10n ** 18n;
export const TARGET_DURATION = 86_400n;
export const PACE_PRICE = 2n * 10n ** 16n;
export const DOUBLING = 150n;
export const MINT_WINDOW = 172_800n;
export const BID_LOCK = 3600n;
/** PunkVault.REWARD, paid to whoever triggers a punk purchase */
export const VAULT_REWARD = 10n ** 17n;
/** the margin the page adds to the mint price, in percent (msg.value is a maximum, the excess is refunded) */
export const DEFAULT_MINT_MARGIN_PERCENT = 5;

type Num = bigint | number;
const big = (v: Num): bigint => (typeof v === "bigint" ? v : BigInt(v));

/**
 * Collection.price(): the public mint follows a target pace (publicSupply over TARGET_DURATION).
 * On pace the price is PACE_PRICE; every DOUBLING mints ahead doubles it, every DOUBLING behind
 * halves it, linear in between, capped at MAX_PRICE, zero after 64 halvings. Integer arithmetic
 * identical to the contract (floor division of a signed value).
 */
export function priceAt(publicMinted: Num, publicSupply: Num, mintStart: Num, now: Num): bigint {
  const t = big(now), start = big(mintStart);
  const elapsed = t > start ? t - start : 0n;
  const ahead = big(publicMinted) * TARGET_DURATION - elapsed * big(publicSupply);
  const unit = DOUBLING * TARGET_DURATION;
  let q = ahead / unit;                      // bigint division truncates toward zero
  if (ahead % unit < 0n) q -= 1n;
  const r = ahead - q * unit;
  if (q >= 6n) return MAX_PRICE;
  if (q <= -64n) return 0n;
  let p = q >= 0n ? PACE_PRICE << q : PACE_PRICE >> -q;
  p += (p * r) / unit;
  return p > MAX_PRICE ? MAX_PRICE : p;
}

/** mints ahead of the schedule (negative when behind), as a plain number for display */
export function mintsAhead(publicMinted: Num, publicSupply: Num, mintStart: Num, now: Num): number {
  const t = big(now), start = big(mintStart);
  const elapsed = t > start ? t - start : 0n;
  return Number(big(publicMinted)) - Number(elapsed * big(publicSupply)) / Number(TARGET_DURATION);
}

/** Collection.mintOpen() */
export function mintOpenAt(publicMinted: Num, publicSupply: Num, mintStart: Num, now: Num): boolean {
  const t = big(now), start = big(mintStart);
  return t >= start && t < start + MINT_WINDOW && big(publicMinted) < big(publicSupply);
}

/** seconds until the public mint closes for good (0 once closed) */
export function secondsToClose(mintStart: Num, now: Num): bigint {
  const end = big(mintStart) + MINT_WINDOW, t = big(now);
  return t < end ? end - t : 0n;
}

/**
 * The value to send with a mint: the price plus a margin, so a price that moved up between reading
 * and inclusion still goes through (the contract refunds the excess). Same rounding as the page:
 * price * (100 + margin) / 100.
 */
export function withMargin(price: bigint, marginPercent: number = DEFAULT_MINT_MARGIN_PERCENT): bigint {
  if (!Number.isInteger(marginPercent) || marginPercent < 0 || marginPercent > 1000) throw new CoreError("BAD_AMOUNT", "Invalid margin.");
  return (price * BigInt(100 + marginPercent)) / 100n;
}

/**
 * The smallest bid the contract accepts given the standing bid. A dead bid (its key can no longer
 * receive the piece) sets no bar: pass `acceptable = false`. Otherwise at least 5% more, and
 * strictly more. Matches Collection.bid and the page's floor.
 */
export function minNextBid(standing: bigint | null | undefined, acceptable = true): bigint {
  const s = standing && acceptable ? standing : 0n;
  if (s === 0n) return 1n;
  return s / 20n > 0n ? s + s / 20n : s + 1n;
}

/** a bid amount the contract can store (uint96) */
export function assertBidAmount(amount: bigint, standing: bigint | null | undefined, acceptable = true): void {
  const floor = minNextBid(standing, acceptable);
  if (amount < floor) {
    throw new CoreError("BID_TOO_LOW", floor > 1n ? "A bid must beat the standing bid by at least 5%." : "The amount must be greater than zero.", { minimum: floor });
  }
  if (amount > MAX_U96) throw new CoreError("PRICE_RANGE", "Amount too high.");
}
