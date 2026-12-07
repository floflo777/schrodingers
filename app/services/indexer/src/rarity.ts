// Rarity ranks and trait counts over the minted cats, delegated to app/packages/art so the indexer
// and the rest of the app can never disagree on what "rarest" means.

import type { Traits } from "../../../shared/api.ts";
import { rarityRanks as artRanks, traitCounts, type ArtTraits } from "./art.ts";

export const SLOTS: Array<keyof Traits> = ["head", "eyes", "mouth", "neck", "mark", "coat"];

export type TraitCounts = Record<keyof Traits | "type", Record<string, number>>;

export const traitCount = (t: Traits): number => SLOTS.reduce((n, s) => n + (t[s] === null ? 0 : 1), 0);

/** counts[dimension][value] over the given cats, empty slots under "none" */
export function countTraits(arts: ArtTraits[]): TraitCounts {
  return traitCounts(arts);
}

/**
 * ranks[i] is the rank of entries[i] (1 = rarest). Entries must be in id order: the art package
 * breaks ties by input position, which then means by id.
 */
export function rarityRanks(entries: Array<{ id: number; art: ArtTraits }>): number[] {
  return artRanks(entries.map((e) => e.art));
}
