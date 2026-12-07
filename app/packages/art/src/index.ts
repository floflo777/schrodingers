// @pq/art: traits from a seed and pixel rendering of the cats. See SPEC.md.
export {
  TYPES, SLOTS, BACKGROUNDS, COUNT_WEIGHTS, NO_BLAZE, SLOT_IDS,
  allowedValues, displayName, emptyTraits, slotDef, traitCount, typeDef, valueDef,
  type BackgroundDef, type CatType, type Rgb, type Slot, type SlotDef, type Traits, type TypeDef, type ValueDef,
} from "./catalog";
export { traitsFromSeed, SeedReader, type Hex } from "./seed";
export { renderGrid, type Cat, type Pixels } from "./render";
export { toSvg, gridToSvg, gridToPng, toPngDataUri, type SvgOptions } from "./image";
export { traitCounts, rarityScore, rarityRanks, DIMENSIONS, NONE, type Dimension, type Rated, type TraitCounts } from "./rarity";
export { buildGrid, BASE, SIZE } from "./grid";
