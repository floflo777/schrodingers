// Seed -> traits. The full algorithm is specified in SPEC.md; a Solidity renderer must reproduce
// it bit for bit, so keep this file and SPEC.md in lockstep.
//
// The PRNG is mixed-radix extraction from the seed read as one uint256:
//   draw(m) = s mod m;  s = s div m
// It needs no hashing and is exact: the seed is a keccak output (uniform over 2^256) and all the
// moduli of one cat multiply to less than 2^103, so every draw is uniform to within 2^-130.

import {
  allowedValues, BACKGROUNDS, COUNT_WEIGHTS, emptyTraits, SLOTS, TYPES,
  type CatType, type SlotDef, type Traits,
} from "./catalog";
import type { Cat } from "./render";

export type Hex = `0x${string}`;

/** Draws numbers from a 256-bit seed by repeated division. */
export class SeedReader {
  private s: bigint;

  constructor(seed: Hex) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(seed)) throw new Error("seed must be 32 bytes of hex");
    this.s = BigInt(seed); // big-endian, as uint256(bytes32) in Solidity
  }

  /** Uniform integer in [0, m). */
  draw(m: number): number {
    const mb = BigInt(m);
    const r = this.s % mb;
    this.s /= mb;
    return Number(r);
  }

  /** Index i such that cum[i-1] <= r < cum[i], with r = draw(sum of weights). */
  pick(weights: readonly number[]): number {
    const total = weights.reduce((a, b) => a + b, 0);
    let r = this.draw(total);
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i]!;
      if (r < 0) return i;
    }
    throw new Error("unreachable");
  }
}

/** Traits of a cat from its 32-byte seed (seedOf(id) on chain). Deterministic. */
export function traitsFromSeed(seed: Hex): Cat {
  const rd = new SeedReader(seed);
  // 1. Type, weighted by the target counts 4000/3400/2479/88/24/9.
  const type: CatType = TYPES[rd.pick(TYPES.map((t) => t.weight))]!.id;
  // 2. Number of traits, weighted by the CryptoPunks attribute-count histogram.
  const n = rd.pick(COUNT_WEIGHTS);
  // 3. n distinct slots, weighted, without replacement; then one value per slot, uniform.
  const traits: Traits = emptyTraits();
  const pool: SlotDef[] = [...SLOTS];
  for (let k = 0; k < n; k++) {
    const slot = pool.splice(rd.pick(pool.map((s) => s.weight)), 1)[0]!;
    const values = allowedValues(type, slot.id);
    traits[slot.id] = values[rd.draw(values.length)]!.id;
  }
  // 4. Background 80/13/7.
  const bg = rd.pick(BACKGROUNDS.map((b) => b.weight));
  return { type, traits, bg };
}
