// The single place where the indexer depends on app/packages/art (imported from source by relative
// path; src/register.ts lets Node resolve that package's extensionless imports).
//
// Used: traitsFromSeed(seed) -> { type, traits, bg }, and the rarity helpers, so the ranks and trait
// counts served by the API are exactly the ones the art package defines (type + six slots, an empty
// slot counting as "none"; background excluded; rank 1 = rarest, ties by input order).
//
// Traits are never stored: they are recomputed from the stored seeds at each start, so a new version
// of the art package takes effect on restart without re-indexing.

import type { CatType, Traits } from "../../../shared/api.ts";

export { traitsFromSeed, rarityRanks, traitCounts } from "../../../packages/art/src/index.ts";

/** what traitsFromSeed returns (the art package's `Cat`) */
export interface ArtTraits { type: CatType; traits: Traits; bg: number }
