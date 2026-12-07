// Character-grid stage: the fixed 24x24 template (base.py of the original Python generator) and the head edits that
// change the template itself before it is coloured (head.py of the original Python generator: ears, crown tuft,
// scruffy coat, marks). Each cell is one character; the coat stage (render.ts) maps characters
// to colours:
//   .  background     K  outline     O  fur        s  stripe     W  white areas
//   P  pink (ears, nose)             k  pupil      B  left eye   A  right eye
//   C  collar         G  pendant     g  pendant shade
//   M  darker/lighter fur (marks, folded ears)     L  white blaze

import type { Traits } from "./catalog";

export const SIZE = 24;

export const BASE: readonly string[] = [
  "........................",
  "........................",
  ".....K.........K........",
  "....KOK.......KOK.......",
  "....KOOK.....KOOK.......",
  "...KOPOOK....KOPOK......",
  "...KOOOOOKKKKKOPOK......",
  "...KOOOOsOsOsOOOOOK.....",
  "...KOOOOsOsOsOOOOOK.....",
  "...KOOOOOOOOOOOOOOOK....",
  "...KOBkOOOAkOOOOOOOK....",
  "...KOBkOOOAkOOOOssOK....",
  "..KOOOOWPWOOOOOOOOOK....",
  "..KOWWWWKWWWOOOssOOOK...",
  "...KWWWWWWWWOOOOOOOK....",
  "....KWWWWWWOOOOOOOK.....",
  ".....KKWWWWOOOOOKK......",
  "......KCCCGCCCCCK.......",
  ".....KOOWWgWOOOOK.......",
  "....KOOOWWWWOOOOOK......",
  "...KOOOOWWWWOOOOOOK.....",
  "...KOOOOWWWWWOOOOOK.....",
  "..KOOOOOWWWWWOOOOOOK....",
  "..KOOOOOWWWWWOOOOOOK....",
];

/** Ear shapes: rows replacing the template from row `y0` (head.py EARS). */
export const EARS: Record<string, { y0: number; rows: readonly string[] }> = {
  "small-ears": {
    y0: 2,
    rows: [
      "........................",
      "........................",
      "....KK.........KK.......",
      "...KOOK.......KOOK......",
      "...KOOOOOKKKKKOOOOK.....",
    ],
  },
  "big-ears": {
    y0: 0,
    rows: [
      ".....K.........K........",
      "....KOK.......KOK.......",
      "....KPOK.....KOPK.......",
      "....KPOK.....KOPK.......",
      "...KOPOOK....KOPOK......",
      "...KOPOOK....KOPOK......",
      "...KOOOOOKKKKKOPOK......",
    ],
  },
  "folded-ears": {
    y0: 2,
    rows: [
      "........................",
      "........................",
      "....KKKK.....KKKK.......",
      "...KOOOMK...KMOOOK......",
      "...KOOOOOKKKKOOOOOK.....",
    ],
  },
  "lynx-ears": {
    y0: 0,
    rows: [
      ".....K.........K........",
      ".....K.........K........",
      ".....K.........K........",
      "....KOK.......KOK.......",
      "....KOOK.....KOOK.......",
      "...KOPOOK....KOPOK......",
      "...KOOOOOKKKKKOPOK......",
    ],
  },
};

type Cell = readonly [x: number, y: number, ch: string];

/** Crown tuft (head.py CROWN["houppe"]). */
export const TUFT: readonly Cell[] = [
  [10, 2, "K"], [12, 2, "K"], [10, 3, "K"], [12, 3, "K"], [11, 3, "K"], [9, 4, "K"], [10, 4, "O"],
  [11, 4, "K"], [12, 4, "O"], [13, 4, "K"], [9, 5, "K"], [10, 5, "O"], [11, 5, "O"], [12, 5, "O"],
  [13, 5, "K"], [10, 6, "O"], [11, 6, "O"], [12, 6, "O"],
];

/** Static marks (head.py MARKS); each cell is only painted over O, s or W. */
export const MARKS: Record<string, readonly Cell[]> = {
  spot: [
    [9, 9, "M"], [10, 9, "M"], [11, 9, "M"], [12, 9, "M"], [9, 10, "M"], [12, 10, "M"], [9, 11, "M"],
    [12, 11, "M"], [10, 12, "M"], [11, 12, "M"],
  ],
  blaze: [[8, 6, "L"], [8, 7, "L"], [8, 8, "L"], [8, 9, "L"], [8, 10, "L"], [8, 11, "L"], [9, 9, "L"], [7, 9, "L"]],
};

/** Tuft points of the scruffy coat (head.py cheeks("hirsute")). */
export const SCRUFFY: readonly (readonly [number, number])[] = [
  [19, 8], [20, 10], [21, 13], [19, 16], [19, 19], [20, 21], [2, 10], [1, 13], [3, 19],
];

/** Python list indexing: a negative index counts from the end. */
const py = (i: number): number => (i < 0 ? i + SIZE : i);

function scruffy(g: string[][]): void {
  // Literal port of the Python loop, including its order-dependent side effects: a tuft point on
  // background becomes outline, and an outline neighbour of it becomes fur when the pixel beyond
  // that neighbour is neither background nor outline.
  for (const [x, y] of SCRUFFY) {
    const row = g[y]!;
    if (row[x] === ".") row[x] = "K";
    for (const dx of [-1, 1]) {
      const n = py(x - dx);
      if (row[n] === "K" && row[x] === "K") {
        const beyond = row[py(x - 2 * dx)]!;
        if (beyond !== "." && beyond !== "K") row[n] = "O";
      }
    }
  }
}

/** The character grid of a cat: template + ears + tuft + scruffy coat + mark (head.build). */
export function buildGrid(traits: Traits): string[][] {
  const g = BASE.map((r) => r.split(""));
  const ears = traits.head ? EARS[traits.head] : undefined;
  if (ears) ears.rows.forEach((r, i) => (g[ears.y0 + i] = r.split("")));
  if (traits.head === "tuft") for (const [x, y, ch] of TUFT) g[y]![x] = ch;
  if (traits.coat === "scruffy") scruffy(g);
  if (traits.mark === "dark-ears") {
    // Dynamic mark: every fur or pink cell of rows 0..5 turns dark, so it follows the ear shape.
    for (let y = 0; y < 6; y++) for (let x = 0; x < SIZE; x++) if ("OP".includes(g[y]![x]!)) g[y]![x] = "M";
  } else if (traits.mark) {
    for (const [x, y, ch] of MARKS[traits.mark]!) if ("OsW".includes(g[y]![x]!)) g[y]![x] = ch;
  }
  return g;
}
