import type { CatSummary, CatType } from "@shared/api";
import placeholder from "@/data/placeholder-art.json";

import { toSvg } from "@art";

// The single place the site turns a cat into an image URL: packages/art renders the 24x24 grid from
// type + traits + background (the same function the on-chain renderer reproduces), as a data: SVG
// URI (CSP img-src data:), memoized by id. The placeholder PNGs (from the first page) are only used for
// the marketing art and as a fallback if rendering throws.

export type ArtInput = Pick<CatSummary, "id" | "type" | "traits" | "bg">;

const art = placeholder as Record<string, string>;
const POOLS: Record<CatType, string[]> = {
  ginger: ["type_roux", "hero", "strip1", "strip3", "strip12", "strip13"],
  grey: ["type_gris", "strip2", "strip7", "strip8", "strip9", "strip10", "strip11"],
  white: ["type_blanc", "strip0", "strip4", "strip5", "strip6"],
  zombie: ["type_zombie"],
  alien: ["type_alien"],
  schrodinger: ["type_schrodinger"],
};

const cache = new Map<number, string>();

export function catImage(c: ArtInput): string {
  const hit = cache.get(c.id);
  if (hit) return hit;
  let src: string;
  try {
    src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(toSvg({ type: c.type, traits: c.traits, bg: c.bg }, { scale: 1 }));
  } catch {
    const pool = POOLS[c.type];
    src = art[pool[(c.id * 7 + 3) % pool.length]!]!;
  }
  cache.set(c.id, src);
  return src;
}

/** fixed art used by marketing sections (hero, type cards) */
export function namedArt(key: "hero" | `type_${"roux" | "gris" | "blanc" | "zombie" | "alien" | "schrodinger"}` | `strip${number}`): string {
  return art[key] ?? art.hero!;
}

export const TYPE_ART: Record<CatType, string> = {
  ginger: art.type_roux!, grey: art.type_gris!, white: art.type_blanc!,
  zombie: art.type_zombie!, alien: art.type_alien!, schrodinger: art.type_schrodinger!,
};
