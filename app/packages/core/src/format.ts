// User-facing amounts and ids. English formatting ("1.5 ETH"); input accepts "." or "," as the
// decimal separator, like the old page accepted both.

import { CoreError } from "./errors.ts";

/**
 * Wei to an ETH string with at most six decimals, trailing zeros removed. `ceil` rounds up at the
 * sixth decimal (used for prices to pay, so the shown amount is never below the real one).
 */
export function formatEth(wei: bigint, ceil = false): string {
  const unit = 10n ** 12n;
  let v = wei / unit;
  if (ceil && wei % unit !== 0n) v += 1n;
  const int = v / 1000000n;
  const frac = (v % 1000000n).toString().padStart(6, "0").replace(/0+$/, "");
  return int.toString() + (frac ? "." + frac : "") + " ETH";
}

/** "1.5", "1,5", "0.000000000000000001" to wei. Throws BAD_AMOUNT on anything else. */
export function parseEth(text: string): bigint {
  const t = String(text).trim().replace(",", ".");
  if (!/^[0-9]+(\.[0-9]{1,18})?$/.test(t)) throw new CoreError("BAD_AMOUNT", "Unreadable amount. Write for example 1.5.");
  const [int, frac = ""] = t.split(".");
  return BigInt(int!) * 10n ** 18n + BigInt(frac.padEnd(18, "0"));
}

/** a piece (or punk) number between 0 and `max`. Throws BAD_ID. */
export function parseId(text: string | number, max = 9999): number {
  const t = String(text).trim();
  if (!/^[0-9]{1,5}$/.test(t) || Number(t) > max) throw new CoreError("BAD_ID", "Invalid number.");
  return Number(t);
}

/** first 8 and last 8 hex digits of a key, for display */
export const shortKey = (k: string): string => k.slice(2, 10) + "…" + k.slice(-8);
