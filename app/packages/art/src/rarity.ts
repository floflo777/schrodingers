// Trait counts and statistical rarity over a set of cats (normally: every minted cat).
//
// Score of a cat = product over the 7 dimensions (type + the 6 slots) of the frequency of its
// value in the set, where an empty slot counts as the value "none" with its own frequency.
//   score(cat) = f(type) * f(head) * f(eyes) * f(mouth) * f(neck) * f(mark) * f(coat)
//   f(value)   = (number of cats with that value in that dimension) / (number of cats)
// This is the probability of the cat's exact combination if the dimensions were independent; the
// lowest score is the rarest. Rank 1 = rarest. Ties (identical combinations, or equal products)
// share nothing: they are broken by position in the input (lower index = better rank), so ranks
// are always a permutation of 1..N. Computed with sums of logarithms to stay well conditioned.
// The background is cosmetic and not part of rarity.

import { SLOT_IDS, type CatType, type Slot } from "./catalog";

export const NONE = "none";

export interface Rated {
  type: CatType;
  traits: Record<Slot, string | null>;
}

export type Dimension = Slot | "type";
export const DIMENSIONS: readonly Dimension[] = ["type", ...SLOT_IDS];

/** counts[dimension][value]; empty slots are counted under "none". */
export type TraitCounts = Record<Dimension, Record<string, number>>;

const valueOf = (cat: Rated, d: Dimension): string => (d === "type" ? cat.type : cat.traits[d] ?? NONE);

export function traitCounts(cats: readonly Rated[]): TraitCounts {
  const counts = Object.fromEntries(DIMENSIONS.map((d) => [d, {} as Record<string, number>])) as TraitCounts;
  for (const cat of cats)
    for (const d of DIMENSIONS) {
      const v = valueOf(cat, d);
      counts[d][v] = (counts[d][v] ?? 0) + 1;
    }
  return counts;
}

/** log(score): sum of log frequencies. More negative = rarer. */
export function rarityScore(cat: Rated, counts: TraitCounts, total: number): number {
  let s = 0;
  for (const d of DIMENSIONS) s += Math.log((counts[d][valueOf(cat, d)] ?? 0) / total);
  return s;
}

/** Rank of each cat, in input order (1 = rarest). */
export function rarityRanks(cats: readonly Rated[]): number[] {
  const counts = traitCounts(cats);
  const scores = cats.map((c) => rarityScore(c, counts, cats.length));
  const order = cats.map((_, i) => i).sort((a, b) => scores[a]! - scores[b]! || a - b);
  const ranks = new Array<number>(cats.length);
  order.forEach((i, r) => (ranks[i] = r + 1));
  return ranks;
}
