import type { Stats } from "@shared/api";
import { CONFIG } from "@/config";

// Everything about the public mint price lives here, so the curve can change in one place.
//
// Exact port of Collection.price() (src/Collection.sol), target pace:
//   elapsed = now - mintStart (0 before)
//   ahead   = publicMinted * TARGET_DURATION - elapsed * publicSupply      (mints ahead of a 24 h
//             schedule, in units of 1/TARGET_DURATION mint; negative when behind)
//   unit    = DOUBLING * TARGET_DURATION
//   q = floor(ahead / unit), r = ahead - q * unit
//   q >= 6 -> MAX_PRICE ; q <= -64 -> 0
//   p = q >= 0 ? PACE_PRICE << q : PACE_PRICE >> -q ;  p += p * r / unit ;  capped at MAX_PRICE
// mintOpen(): mintStart <= now < mintStart + MINT_WINDOW and publicMinted < publicSupply.
// Inputs come from the API's Stats (mintStart, publicMinted, publicSupply and the curve constants,
// with src/config.ts as fallback); the browser clock stands in for block.timestamp.

export interface Curve { targetDuration: bigint; pacePrice: bigint; maxPrice: bigint; doubling: bigint; mintWindow: number }

export const DEFAULT_CURVE: Curve = {
  targetDuration: BigInt(CONFIG.TARGET_DURATION), pacePrice: CONFIG.PACE_PRICE, maxPrice: CONFIG.MAX_PRICE,
  doubling: CONFIG.DOUBLING, mintWindow: CONFIG.MINT_WINDOW,
};

export function curveOf(s: Stats): Curve {
  return {
    targetDuration: BigInt(s.targetDuration || CONFIG.TARGET_DURATION),
    pacePrice: s.pacePrice ? BigInt(s.pacePrice) : CONFIG.PACE_PRICE,
    maxPrice: s.maxPrice ? BigInt(s.maxPrice) : CONFIG.MAX_PRICE,
    doubling: BigInt(s.doubling || Number(CONFIG.DOUBLING)),
    mintWindow: s.mintWindow || CONFIG.MINT_WINDOW,
  };
}

/** mints ahead of schedule, in 1/targetDuration units (the contract's `ahead`) */
export function aheadUnits(c: Curve, publicMinted: number, publicSupply: number, mintStart: number, now: number): bigint {
  const elapsed = BigInt(Math.max(0, Math.floor(now) - mintStart));
  return BigInt(publicMinted) * c.targetDuration - elapsed * BigInt(publicSupply);
}

/** Collection.price() */
export function priceFor(c: Curve, publicMinted: number, publicSupply: number, mintStart: number, now: number): bigint {
  const unit = c.doubling * c.targetDuration;
  const ahead = aheadUnits(c, publicMinted, publicSupply, mintStart, now);
  let q = ahead / unit;                    // BigInt division truncates toward zero
  if (ahead % unit < 0n) q -= 1n;          // floor, like the contract
  const r = ahead - q * unit;
  if (q >= 6n) return c.maxPrice;
  if (q <= -64n) return 0n;
  let p = q >= 0n ? c.pacePrice << q : c.pacePrice >> -q;
  p += (p * r) / unit;
  return p > c.maxPrice ? c.maxPrice : p;
}

/** msg.value the page sends: a maximum, the contract refunds the excess in the same transaction */
export function mintValue(p: bigint, marginPct: number = CONFIG.MINT_MARGIN_PCT): bigint {
  return (p * BigInt(100 + marginPct)) / 100n;
}

export type Phase = "upcoming" | "open" | "closed" | "soldout";
export type Pace = "behind" | "on" | "ahead";

export interface PriceView {
  phase: Phase;
  price: bigint;            // what the next public mint pays if sent now
  afterNext: bigint;        // what the one after pays, right after it
  opensIn: number;          // seconds, 0 once open
  closesIn: number;         // seconds left in the 48 h window
  pace: Pace;
  mintsAhead: number;       // whole mints ahead (+) or behind (-) the 24 h schedule
}

export function priceView(s: Stats, now: number): PriceView {
  const c = curveOf(s);
  const minted = s.publicMinted ?? s.minted.public;
  const closesAt = s.mintStart + c.mintWindow;
  const phase: Phase =
    minted >= s.publicSupply ? "soldout" :
    now < s.mintStart ? "upcoming" :
    now >= closesAt ? "closed" : "open";
  const mintsAhead = Number(aheadUnits(c, minted, s.publicSupply, s.mintStart, now) / c.targetDuration);
  const band = Number(c.doubling) / 6; // within ~25 mints of the schedule counts as on schedule
  return {
    phase,
    price: priceFor(c, minted, s.publicSupply, s.mintStart, now),
    afterNext: priceFor(c, minted + 1, s.publicSupply, s.mintStart, now),
    opensIn: Math.max(0, s.mintStart - now),
    closesIn: Math.max(0, closesAt - now),
    pace: mintsAhead > band ? "ahead" : mintsAhead < -band ? "behind" : "on",
    mintsAhead,
  };
}

export const PACE_TEXT: Record<Pace, { label: string; hint: (n: number) => string }> = {
  behind: { label: "Behind schedule", hint: (n) => `${Math.abs(n)} mints behind the 24-hour schedule: the price is easing.` },
  on: { label: "On schedule", hint: () => "Minting at about the 24-hour pace." },
  ahead: { label: "Ahead of schedule", hint: (n) => `${n} mints ahead of the 24-hour schedule: the price is rising.` },
};
