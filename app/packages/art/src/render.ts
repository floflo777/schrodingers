// Pixel stage: colour the character grid (coats.py of the original Python generator draw), then paint the type effects
// and the trait overlays in the exact order of traits.py of the original Python generator render, then the
// Schrödinger second state (gen10.py of the original Python generator draw). Every float operation below is copied from
// the Python (int() truncation of IEEE doubles), so the output is identical pixel for pixel.

import { BACKGROUNDS, type CatType, type Rgb, type Traits } from "./catalog";
import { buildGrid, SIZE } from "./grid";

export interface Cat {
  type: CatType;
  traits: Traits;
  /** Background index into BACKGROUNDS (0..2). */
  bg: number;
}

/** RGB pixels, row-major, 3 bytes per pixel: index (y * 24 + x) * 3. */
export type Pixels = Uint8Array;

// ---- Coat stage ------------------------------------------------------------------------------

const BLACK: Rgb = [0, 0, 0];
const PINK: Rgb = [232, 140, 150];
const PUPIL: Rgb = [20, 16, 24];
const EYE_LEFT: Rgb = [80, 160, 235]; // blue: every cat has the same heterochromia
const EYE_RIGHT: Rgb = [240, 170, 30]; // amber
const COLLAR: Rgb = [40, 44, 80];
const PENDANT: Rgb = [120, 250, 255];
const PENDANT_SHADE: Rgb = [40, 190, 210];
const WHITE: Rgb = [250, 244, 232];

export interface Coat {
  fur: Rgb;
  stripe: Rgb | null; // null: stripes drawn as fur
  outline: Rgb;
  pink: Rgb;
  whiteCol: Rgb; // colour of the W areas (and of the blaze on dark coats)
  white: boolean; // false: W areas drawn as fur
}

const coat = (fur: Rgb, stripe: Rgb | null, o: Partial<Coat> = {}): Coat => ({
  fur, stripe, outline: BLACK, pink: PINK, whiteCol: WHITE, white: true, ...o,
});

/** coats.COATS / coats.RARES entries of the six types (schrodinger is added by gen10). */
export const COATS: Record<CatType, Coat> = {
  ginger: coat([226, 138, 58], [178, 92, 36]),
  grey: coat([150, 156, 166], [96, 100, 112]),
  white: coat([234, 228, 216], null),
  zombie: coat([125, 162, 105], [92, 124, 76], { whiteCol: [168, 190, 140], pink: [150, 90, 90] }),
  alien: coat([200, 251, 251], null, { whiteCol: [200, 251, 251], pink: [150, 214, 214], white: false }),
  schrodinger: coat([36, 32, 44], null, { white: false, pink: [200, 120, 140] }),
};

const sum = (c: Rgb): number => c[0] + c[1] + c[2];
const map = (c: Rgb, f: (v: number) => number): Rgb => [f(c[0]), f(c[1]), f(c[2])];

export function cellColour(ch: string, c: Coat): Rgb {
  switch (ch) {
    case "K": return c.outline;
    case "P": return c.pink;
    case "k": return PUPIL;
    case "B": return EYE_LEFT;
    case "A": return EYE_RIGHT;
    case "C": return COLLAR;
    case "G": return PENDANT;
    case "g": return PENDANT_SHADE;
    case "O": return c.fur;
    case "s": return c.stripe ?? c.fur;
    case "W": return c.white ? c.whiteCol : c.fur;
    case "M": // darker fur, or lighter on very dark coats
      return sum(c.fur) > 150
        ? map(c.fur, (v) => Math.trunc(v * 0.55))
        : map(c.fur, (v) => Math.min(255, Math.trunc(v * 1.8 + 30)));
    case "L": // blaze: white, or a darker shade on already white coats
      return sum(c.fur) < 600 ? c.whiteCol : map(c.fur, (v) => Math.trunc(v * 0.82));
    default:
      throw new Error(`unexpected grid character ${JSON.stringify(ch)}`);
  }
}

// ---- Overlay palette and layers (traits.py) --------------------------------------------------

/** traits.C: the overlay palette, by character. */
export const C: Record<string, Rgb> = {
  K: [0, 0, 0], W: [250, 244, 232], w: [214, 202, 186], P: [232, 140, 150],
  R: [196, 60, 60], r: [150, 40, 44], N: [46, 58, 104], n: [30, 38, 72], Y: [236, 190, 70], y: [190, 140, 40],
  G: [120, 250, 255], g: [40, 190, 210], V: [98, 140, 92], v: [70, 104, 66], S: [170, 176, 188], s: [120, 126, 140],
  L: [220, 226, 232], B: [40, 40, 48], T: [150, 110, 74], t: [110, 78, 50], H: [196, 178, 140], h: [150, 132, 98],
  E: [86, 140, 84], e: [58, 100, 58], Q: [150, 230, 240], q: [70, 170, 196], D: [60, 62, 70], Z: [214, 64, 56],
  O: [232, 140, 60], o: [190, 100, 36], F: [200, 208, 218], f: [130, 140, 156], M: [244, 244, 240], m: [210, 214, 220],
  U: [255, 60, 50], u: [255, 170, 160], I: [232, 96, 120], i: [190, 60, 90], X: [140, 84, 60],
};

/** A layer is either rows of characters ('.' = untouched) or a list of cells. */
export type Layer = readonly string[] | readonly (readonly [number, number, string])[];

/** Rows with `empty` leading blank rows (the Python overlays start with "" rows). */
const rows = (empty: number, ...r: string[]): string[] => [...Array<string>(empty).fill(""), ...r];

/** Headwear drawn over everything (traits.HEAD). */
export const HEADWEAR: Record<string, Layer> = {
  beanie: rows(1,
    "..........KKK",
    ".....K...KWWWK.K",
    "....KOK...KWK.KOK",
    "....KRRRRRRRRRRRK",
    "...KRRRRRRRRRRRRK",
    "...KrrrrrrrrrrrrrK",
    "...KrRrRrRrRrRrRrRK"),
  cap: rows(3,
    "........KKKKKK",
    ".......KNNNNNNK",
    "......KNNNNNNNNK",
    "......KNNNNNNNNK",
    "..KKKKKnnnnnnnnK",
    ".KnnnnnKKKKKKKK"),
  beret: rows(3,
    "...........K",
    "......KKKKKKKKK",
    ".....KBBBBBBBBBK",
    ".....KBBBBBBBBBBK",
    "......KKKKKKKKKK"),
  headband: rows(7,
    "...KRRRRRRRRRRRRRK",
    "...KrrrrrrrrrrrrrKR",
    "..................RR"),
  "bucket-hat": rows(3,
    "........KKKKKK",
    ".......KHHHHHHK",
    ".......KHHHHHHK",
    ".....KKhhhhhhhhKK",
    ".....KHHHHHHHHHHK",
    "......KKKKKKKKKK"),
  "forehead-goggles": rows(5,
    "......KKKKKKKKKK",
    "....KKKQQQKKQQQK",
    "....qqKQQQKKQQQKqq",
    "......KKKKKKKKKK"),
  flower: rows(1,
    "...............KK",
    "..............KWWKK",
    ".............KWWYWWK",
    "..............KWWWK",
    "...............KWK",
    "................E"),
};

/** Eyewear (traits.EYEWEAR). */
export const EYEWEAR: Record<string, Layer> = {
  "round-glasses": rows(9,
    "...KKKK..KKKKK",
    "...K..K..K...K",
    "...K..KKKK...K",
    "...KKKK..KKKKK"),
  sunglasses: rows(10,
    "...KKKKKKKKKKKK",
    "...KBBBKKKBBBBK",
    "....KKK...KKKK"),
  "lab-goggles": rows(9,
    "..qqKKKKKKKKKKKqq",
    "....KQQQKKQQQQK",
    "....KQQQKKQQQQK",
    ".....KKK..KKKK"),
  visor: rows(10,
    "...KKKKKKKKKKKK",
    "...KQQQQQQQQQQK",
    "....KKKKKKKKKK"),
  monocle: rows(9,
    ".........KYYYK",
    ".........Y...Y",
    ".........Y...Y",
    ".........KYYYK",
    "...........y",
    "...........y",
    "............y"),
};

/** Mouth items (traits.MOUTH). */
export const MOUTH: Record<string, Layer> = {
  feather: rows(14,
    "......K",
    "....KNK",
    "...KQNQK",
    "..KNQNNK",
    "..KQNQK",
    ".KNNQK",
    ".KQK",
    "K"),
  pipe: [
    [7, 14, "X"], [6, 15, "X"], [5, 15, "X"], [4, 15, "X"], [3, 13, "K"], [2, 13, "K"], [1, 14, "K"], [4, 14, "K"],
    [1, 15, "K"], [4, 16, "K"], [2, 16, "K"], [3, 16, "K"], [2, 14, "X"], [3, 14, "X"], [2, 15, "X"], [3, 15, "X"],
    [2, 12, "L"], [3, 11, "L"],
  ],
};

/** Neck pendants (traits.NECK); "collar" keeps the plain collar, "scarf" is drawn separately. */
export const NECK: Record<string, Layer> = {
  collar: [],
  crystal: [
    [10, 17, "N"], [10, 18, "K"], [9, 19, "K"], [10, 19, "G"], [11, 19, "K"], [8, 20, "K"], [9, 20, "G"], [10, 20, "g"],
    [11, 20, "g"], [12, 20, "K"], [9, 21, "K"], [10, 21, "g"], [11, 21, "K"], [10, 22, "K"],
  ],
  cube: [
    [9, 17, "g"], [10, 17, "G"], [11, 17, "G"], [9, 18, "g"], [10, 18, "G"], [11, 18, "g"], [9, 19, "g"], [10, 19, "g"],
    [11, 19, "g"],
  ],
  key: [
    [10, 17, "N"], [9, 18, "Y"], [10, 18, "Y"], [11, 18, "Y"], [9, 19, "Y"], [11, 19, "Y"], [9, 20, "Y"], [10, 20, "Y"],
    [11, 20, "Y"], [10, 21, "y"], [10, 22, "y"], [11, 22, "y"], [10, 23, "y"], [11, 23, "y"],
  ],
  bell: [[10, 17, "Y"], [11, 17, "Y"], [10, 18, "y"], [11, 18, "y"], [9, 18, "Y"], [12, 18, "Y"]],
  "bow-tie": [[8, 17, "R"], [9, 17, "R"], [10, 17, "r"], [11, 17, "R"], [12, 17, "R"], [8, 18, "R"], [12, 18, "R"]],
  bandana: [
    [8, 17, "Z"], [9, 17, "Z"], [10, 17, "Z"], [11, 17, "Z"], [12, 17, "Z"], [9, 18, "Z"], [10, 18, "Z"], [11, 18, "Z"],
    [10, 19, "Z"],
  ],
};

export const SCARF: Layer = rows(16,
  "......KRRRRRRRRRRK",
  "......KrrrrrrrrrrK",
  ".............KRRK",
  ".............KRrK",
  "..............KK");

/** Pixels lightened by the cube's glow (traits.render, after the neck). */
export const CUBE_GLOW: readonly (readonly [number, number])[] = [[8, 18], [12, 18], [10, 20], [8, 19], [12, 19]];

// ---- Pixel helpers ---------------------------------------------------------------------------

const idx = (x: number, y: number): number => (y * SIZE + x) * 3;

function get(px: Pixels, x: number, y: number): Rgb {
  const i = idx(x, y);
  return [px[i]!, px[i + 1]!, px[i + 2]!];
}

function set(px: Pixels, x: number, y: number, c: Rgb): void {
  const i = idx(x, y);
  px[i] = c[0];
  px[i + 1] = c[1];
  px[i + 2] = c[2];
}

const same = (a: Rgb, b: Rgb): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/** traits.put: paint a layer with the overlay palette. */
function put(px: Pixels, layer: Layer): void {
  for (let y = 0; y < layer.length; y++) {
    const item = layer[y]!;
    if (typeof item === "string") {
      for (let x = 0; x < Math.min(item.length, SIZE); x++) if (item[x] !== ".") set(px, x, y, C[item[x]!]!);
    } else {
      set(px, item[0], item[1], C[item[2]]!);
    }
  }
}

// ---- Render ----------------------------------------------------------------------------------

/** The 24x24 RGB image of a cat. Pure: same cat, same bytes. */
export function renderGrid(cat: Cat): Pixels {
  const bgDef = BACKGROUNDS[cat.bg];
  if (!bgDef) throw new Error(`bad background ${cat.bg}`);
  const bg = bgDef.rgb;
  const c = COATS[cat.type];
  if (!c) throw new Error(`bad type ${cat.type}`);
  const { traits: t } = cat;
  const fur = c.fur;
  const px: Pixels = new Uint8Array(SIZE * SIZE * 3);

  // 1. Coat: colour the character grid (template + ears, tuft, scruffy coat, mark).
  const g = buildGrid(t);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const ch = g[y]![x]!;
      set(px, x, y, ch === "." ? bg : cellColour(ch, c));
    }

  // 2. Type effects (traits.rare_fx).
  if (cat.type === "zombie") {
    for (const [x, y] of [[5, 10], [5, 11], [10, 10], [10, 11]] as const) set(px, x, y, [196, 40, 40]);
    for (const [x, y] of [[14, 7], [15, 8], [16, 7], [13, 16], [14, 15]] as const) set(px, x, y, [70, 92, 58]);
  } else if (cat.type === "alien") {
    for (const [x, y] of [[5, 10], [5, 11], [10, 10], [10, 11]] as const) set(px, x, y, [40, 130, 140]);
    for (const [x, y] of [[15, 11], [16, 12], [15, 15], [16, 16]] as const) set(px, x, y, [150, 214, 214]);
  }

  // 3. Expressions. In gen10 the eye expressions and the tongue share one key and cannot coexist;
  //    here both are drawn (they touch disjoint pixels), see SPEC.md.
  if (t.eyes === "asleep") {
    for (const [x, y] of [[5, 10], [6, 10], [5, 11], [6, 11], [10, 10], [11, 10], [10, 11], [11, 11]] as const)
      set(px, x, y, fur);
    for (const x of [5, 6, 10, 11]) set(px, x, 11, BLACK);
  }
  if (t.eyes === "half-closed") for (const x of [5, 6, 10, 11, 12]) set(px, x, 10, BLACK);
  if (t.eyes === "wink")
    for (const x of [10, 11, 12]) {
      set(px, x, 10, fur);
      set(px, x, 11, BLACK);
    }
  if (t.mouth === "tongue") {
    set(px, 8, 14, C.I!);
    set(px, 9, 14, C.I!);
    set(px, 8, 15, C.i!);
    set(px, 9, 15, C.I!);
  }

  // 4. Neck. No neck trait means no collar at all: the collar row becomes fur.
  if (t.neck === null) {
    for (let x = 7; x < 16; x++) set(px, x, 17, fur);
    set(px, 10, 17, fur);
    set(px, 10, 18, c.white ? c.whiteCol : fur);
  } else if (t.neck === "scarf") {
    put(px, SCARF);
  } else {
    set(px, 10, 17, C.N!); // the pendant is replaced by a collar stud
    set(px, 10, 18, get(px, 9, 18));
    put(px, NECK[t.neck]!);
  }
  if (t.neck === "cube")
    for (const [x, y] of CUBE_GLOW) {
      const [r, gg, b] = get(px, x, y);
      set(px, x, y, [Math.trunc(r * 0.5 + 120 * 0.5), Math.trunc(gg * 0.5 + 250 * 0.5), Math.trunc(b * 0.5 + 255 * 0.5)]);
    }

  // 5. Mouth items, eyewear, then headwear on top.
  if (t.mouth && MOUTH[t.mouth]) put(px, MOUTH[t.mouth]!);
  if (t.eyes && EYEWEAR[t.eyes]) put(px, EYEWEAR[t.eyes]!);
  if (t.head && HEADWEAR[t.head]) put(px, HEADWEAR[t.head]!);

  // 6. Schrödinger: a second, half-transparent state of the cat, offset 2 px left and 1 px up,
  //    visible only over the background (gen10.draw).
  if (cat.type === "schrodinger") {
    const src = px.slice();
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) {
        const sx = x - 2;
        const sy = y + 1;
        if (sx < 0 || sx >= SIZE || sy >= SIZE) continue;
        const s = get(src, sx, sy);
        if (same(get(px, x, y), bg) && !same(s, bg))
          set(px, x, y, [
            Math.trunc(bg[0] * 0.5 + s[0] * 0.5),
            Math.trunc(bg[1] * 0.5 + s[1] * 0.5),
            Math.trunc(bg[2] * 0.5 + s[2] * 0.5),
          ]);
      }
  }
  return px;
}
