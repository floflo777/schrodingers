import type { CatType, Traits } from "@shared/api";

// The six types, like the CryptoPunks types. Targets over the whole 10,000 (gen10.py of the original Python generator).
// Display names live only here: the API keys ("schrodinger", ...) never change, the labels can.
export const TYPES: readonly { key: CatType; label: string; target: number; rare: boolean }[] = [
  { key: "ginger", label: "Ginger", target: 4000, rare: false },
  { key: "grey", label: "Grey", target: 3400, rare: false },
  { key: "white", label: "White", target: 2479, rare: false },
  { key: "zombie", label: "Zombie", target: 88, rare: true },
  { key: "alien", label: "Alien", target: 24, rare: true },
  { key: "schrodinger", label: "Superposed", target: 9, rare: true },
];
export const TYPE_LABEL: Record<CatType, string> = Object.fromEntries(TYPES.map((t) => [t.key, t.label])) as Record<CatType, string>;

export type Slot = keyof Traits;
export const SLOTS: readonly { key: Slot; label: string }[] = [
  { key: "head", label: "Head" },
  { key: "eyes", label: "Eyes" },
  { key: "mouth", label: "Mouth" },
  { key: "neck", label: "Neck" },
  { key: "mark", label: "Mark" },
  { key: "coat", label: "Coat" },
];

/** trait values are stored as kebab or plain lowercase strings; this makes a label */
export function traitLabel(v: string): string {
  const s = v.replace(/[-_]/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
