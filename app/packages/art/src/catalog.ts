// The single table of every public id: types, slots, slot values and backgrounds.
// Ids are stable lowercase English slugs (what the API carries); `name` is the display name;
// `py` is the name in the original Python generator (Python, French), kept for the golden tests and for reference.
//
// ORDER MATTERS: the order of TYPES, SLOTS, each slot's values and BACKGROUNDS is part of the
// seed -> traits algorithm (SPEC.md). Never reorder or insert; only append, and only with a new
// algorithm version.

import type { CatType, Traits } from "../../../shared/api";

export type { CatType, Traits };
export type Slot = keyof Traits;
export type Rgb = readonly [number, number, number];

export interface TypeDef {
  id: CatType;
  name: string;
  /** Key in gen10.TYPES. */
  py: string;
  /** Coat key in coats.COATS / coats.RARES. */
  coat: string;
  /** Out of 10,000 (the target counts). */
  weight: number;
}

export const TYPES: readonly TypeDef[] = [
  { id: "ginger", name: "Ginger", py: "roux", coat: "roux tigré", weight: 4000 },
  { id: "grey", name: "Grey", py: "gris", coat: "gris tigré", weight: 3400 },
  { id: "white", name: "White", py: "blanc", coat: "blanc", weight: 2479 },
  { id: "zombie", name: "Zombie", py: "zombie", coat: "zombie", weight: 88 },
  { id: "alien", name: "Alien", py: "alien", coat: "alien", weight: 24 },
  { id: "schrodinger", name: "Schrödinger", py: "schrödinger", coat: "schrodinger", weight: 9 },
];

/**
 * What a value does when drawn. `key` is the gen10 trait-dict key it sets in Python
 * (oreilles2 / crâne / coiffe / lunettes / expr / bouche / cou / marque / joues).
 */
export interface ValueDef {
  id: string;
  name: string;
  py: string;
  key: string;
}

export interface SlotDef {
  id: Slot;
  name: string;
  /** Slot name in slots.SLOTS. */
  py: string;
  /** Slot choice weight (gen10.W). */
  weight: number;
  values: readonly ValueDef[];
}

const v = (id: string, name: string, py: string, key: string): ValueDef => ({ id, name, py, key });

export const SLOTS: readonly SlotDef[] = [
  {
    id: "head", name: "Head", py: "tête", weight: 70,
    values: [
      v("small-ears", "Small Ears", "petites", "oreilles2"),
      v("big-ears", "Big Ears", "grandes", "oreilles2"),
      v("folded-ears", "Folded Ears", "pliées", "oreilles2"),
      v("lynx-ears", "Lynx Ears", "lynx", "oreilles2"),
      v("tuft", "Tuft", "houppe", "crâne"),
      v("beanie", "Beanie", "bonnet", "coiffe"),
      v("cap", "Cap", "casquette", "coiffe"),
      v("beret", "Beret", "béret", "coiffe"),
      v("headband", "Headband", "bandeau", "coiffe"),
      v("bucket-hat", "Bucket Hat", "bob", "coiffe"),
      v("forehead-goggles", "Forehead Goggles", "lunettes de labo", "coiffe"),
      v("flower", "Flower", "fleur", "coiffe"),
    ],
  },
  {
    id: "eyes", name: "Eyes", py: "yeux", weight: 45,
    values: [
      v("round-glasses", "Round Glasses", "lunettes rondes", "lunettes"),
      v("sunglasses", "Sunglasses", "lunettes noires", "lunettes"),
      v("lab-goggles", "Lab Goggles", "lunettes de labo", "lunettes"),
      v("visor", "Visor", "visière", "lunettes"),
      v("monocle", "Monocle", "monocle", "lunettes"),
      v("half-closed", "Half-Closed", "mi-clos", "expr"),
      v("wink", "Wink", "clin d'œil", "expr"),
      v("asleep", "Asleep", "endormi", "expr"),
    ],
  },
  {
    id: "mouth", name: "Mouth", py: "bouche", weight: 25,
    values: [
      v("feather", "Feather", "plume", "bouche"),
      v("pipe", "Pipe", "pipe", "bouche"),
      v("tongue", "Tongue", "langue", "expr"),
    ],
  },
  {
    id: "neck", name: "Neck", py: "cou", weight: 60,
    values: [
      v("collar", "Collar", "collier", "cou"),
      v("crystal", "Crystal", "cristal", "cou"),
      v("cube", "Cube", "cube", "cou"),
      v("key", "Key", "clé", "cou"),
      v("bell", "Bell", "clochette", "cou"),
      v("bow-tie", "Bow Tie", "nœud papillon", "cou"),
      v("bandana", "Bandana", "foulard", "cou"),
      v("scarf", "Scarf", "écharpe", "cou"),
    ],
  },
  {
    id: "mark", name: "Mark", py: "marque", weight: 30,
    values: [
      v("spot", "Spot", "tache", "marque"),
      v("blaze", "Blaze", "liste", "marque"),
      v("dark-ears", "Dark Ears", "oreilles sombres", "marque"),
    ],
  },
  {
    id: "coat", name: "Coat", py: "pelage", weight: 4,
    values: [v("scruffy", "Scruffy", "hirsute", "joues")],
  },
];

/** The blaze is not drawn on these types (gen10 rule: no "liste" on white, alien, schrödinger). */
export const NO_BLAZE: readonly CatType[] = ["white", "alien", "schrodinger"];

export interface BackgroundDef {
  id: string;
  name: string;
  rgb: Rgb;
  /** Out of 100 (gen10 fond weights). */
  weight: number;
}

export const BACKGROUNDS: readonly BackgroundDef[] = [
  { id: "slate", name: "Slate", rgb: [99, 133, 150], weight: 80 },
  { id: "purple", name: "Purple", rgb: [130, 112, 150], weight: 13 },
  { id: "brick", name: "Brick", rgb: [150, 92, 90], weight: 7 },
];

/** CryptoPunks attribute-count histogram, the single 7 folded into 6. Index = trait count. */
export const COUNT_WEIGHTS: readonly number[] = [8, 333, 3560, 4501, 1420, 166, 12];

export const SLOT_IDS: readonly Slot[] = SLOTS.map((s) => s.id);

export function slotDef(slot: Slot): SlotDef {
  const s = SLOTS.find((d) => d.id === slot);
  if (!s) throw new Error(`unknown slot ${slot}`);
  return s;
}

export function typeDef(type: CatType): TypeDef {
  const t = TYPES.find((d) => d.id === type);
  if (!t) throw new Error(`unknown type ${type}`);
  return t;
}

export function valueDef(slot: Slot, id: string): ValueDef {
  const d = slotDef(slot).values.find((x) => x.id === id);
  if (!d) throw new Error(`unknown ${slot} value ${id}`);
  return d;
}

/** Display name of a type, a slot value, or "None" for null. */
export function displayName(slot: Slot | "type", id: string | null): string {
  if (id === null) return "None";
  if (slot === "type") return typeDef(id as CatType).name;
  return valueDef(slot, id).name;
}

/** Values a type may draw in a slot, in draw order. */
export function allowedValues(type: CatType, slot: Slot): readonly ValueDef[] {
  const vals = slotDef(slot).values;
  return slot === "mark" && NO_BLAZE.includes(type) ? vals.filter((x) => x.id !== "blaze") : vals;
}

export function emptyTraits(): Traits {
  return { head: null, eyes: null, mouth: null, neck: null, mark: null, coat: null };
}

export function traitCount(traits: Traits): number {
  return SLOT_IDS.reduce((n, s) => n + (traits[s] === null ? 0 : 1), 0);
}
