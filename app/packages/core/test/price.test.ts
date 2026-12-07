// priceAt against an independent transcription of Collection.price(), helpers, formatting, errors.

import { describe, expect, it } from "vitest";
import {
  assertBidAmount, CoreError, formatEth, minNextBid, parseEth, parseId, mintOpenAt, priceAt, revertError, secondsToClose, withMargin,
} from "../src/index.ts";

/** Collection.price() written as in Solidity (int256, floor via --q), independent of src */
function solidityPrice(minted: bigint, supply: bigint, start: bigint, ts: bigint): bigint {
  const elapsed = ts > start ? ts - start : 0n;
  const ahead = minted * 86400n - elapsed * supply;
  const unit = 150n * 86400n;
  let q = ahead / unit;
  if (ahead % unit < 0n) q--;
  const r = ahead - q * unit;
  if (q >= 6n) return 10n ** 18n;
  if (q <= -64n) return 0n;
  let p = q >= 0n ? (2n * 10n ** 16n) * 2n ** q : (2n * 10n ** 16n) / 2n ** -q;
  p += (p * r) / unit;
  return p > 10n ** 18n ? 10n ** 18n : p;
}

describe("price", () => {
  it("priceAt matches the contract formula", () => {
    const P = 2n * 10n ** 16n, S = 8692n;
    expect(priceAt(0, S, 1000, 1000)).toBe(P);
    expect(priceAt(0, S, 1000, 500)).toBe(P);                 // before the opening
    expect(priceAt(150, S, 1000, 1000)).toBe(2n * P);         // 150 ahead: doubled
    expect(priceAt(1000, S, 1000, 1000)).toBe(10n ** 18n);    // capped
    expect(priceAt(0, S, 0, 86400)).toBe(0n);                 // a day with no mint: zero
    let x = 123456789n;
    const rnd = () => (x = (x * 6364136223846793005n + 1442695040888963407n) % (1n << 64n));
    for (let i = 0; i < 5000; i++) {
      const m = rnd() % (S + 1n);
      const st = rnd() % 2_000_000_000n;
      const now = st - 100n + (rnd() % 200_000n);
      expect(priceAt(m, S, st, now)).toBe(solidityPrice(m, S, st, now));
    }
  });
  it("mint window", () => {
    expect(mintOpenAt(0, 10, 100, 99)).toBe(false);
    expect(mintOpenAt(0, 10, 100, 100)).toBe(true);
    expect(mintOpenAt(0, 10, 100, 100 + 172800)).toBe(false);
    expect(mintOpenAt(10, 10, 100, 200)).toBe(false);
    expect(secondsToClose(100, 100)).toBe(172800n);
    expect(secondsToClose(100, 10 ** 9)).toBe(0n);
  });
  it("5% margin, bid floor", () => {
    expect(withMargin(100n)).toBe(105n);
    expect(withMargin(19n)).toBe(19n); // 19 * 105 / 100 = 19.95 -> 19, as the page computed
    expect(withMargin(1000n, 0)).toBe(1000n);
    expect(() => withMargin(1n, 1.5)).toThrow(CoreError);
    expect(minNextBid(0n)).toBe(1n);
    expect(minNextBid(100n)).toBe(105n);
    expect(minNextBid(19n)).toBe(20n);
    expect(minNextBid(10n ** 18n, false)).toBe(1n);
    expect(() => assertBidAmount(104n, 100n)).toThrow(expect.objectContaining({ code: "BID_TOO_LOW", detail: { minimum: 105n } }));
    expect(() => assertBidAmount(1n << 96n, 0n)).toThrow(expect.objectContaining({ code: "PRICE_RANGE" }));
    expect(() => assertBidAmount(0n, 0n)).toThrow(expect.objectContaining({ code: "BID_TOO_LOW" }));
  });
});

describe("format", () => {
  it("formatEth / parseEth / parseId", () => {
    expect(formatEth(15n * 10n ** 17n)).toBe("1.5 ETH");
    expect(formatEth(0n)).toBe("0 ETH");
    expect(formatEth(1n)).toBe("0 ETH");
    expect(formatEth(1n, true)).toBe("0.000001 ETH");
    expect(parseEth("1,5")).toBe(15n * 10n ** 17n);
    expect(parseEth(" 0.000000000000000001 ")).toBe(1n);
    expect(() => parseEth("1e18")).toThrow(expect.objectContaining({ code: "BAD_AMOUNT" }));
    expect(parseId("42")).toBe(42);
    expect(() => parseId("10000")).toThrow(expect.objectContaining({ code: "BAD_ID" }));
  });
  it("revert reasons", () => {
    expect(revertError(new Error("execution reverted: not listed"))?.detail).toEqual({ reason: "not listed" });
    expect(revertError({ message: "VM Exception while processing transaction: reverted with reason string 'x'" })).toBeNull();
    expect(revertError("execution reverted: price moved")?.code).toBe("REVERT");
  });
});
