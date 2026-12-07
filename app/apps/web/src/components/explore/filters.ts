import type { CatSummary, Listing } from "@shared/api";
import { SLOTS, type Slot } from "@/lib/catalog";

// Client-side filtering and sorting of cats.json. Within a group values are OR-ed, groups are AND-ed.

export type Group = "type" | Slot | "count";
export const GROUPS: readonly Group[] = ["type", ...SLOTS.map((s) => s.key), "count"];
export const NONE = "none";

export type SortKey = "id" | "price-asc" | "price-desc" | "rarity" | "listed-recent" | "sale-recent";
export const SORTS: readonly { key: SortKey; label: string }[] = [
  { key: "id", label: "Number" },
  { key: "price-asc", label: "Price: low to high" },
  { key: "price-desc", label: "Price: high to low" },
  { key: "rarity", label: "Rarest first" },
  { key: "listed-recent", label: "Recently listed" },
  { key: "sale-recent", label: "Last sale" },
];

export interface FilterState {
  sel: Record<Group, Set<string>>;
  listed: boolean;
  sort: SortKey;
}

export const emptySel = (): Record<Group, Set<string>> =>
  Object.fromEntries(GROUPS.map((g) => [g, new Set<string>()])) as Record<Group, Set<string>>;

export function valueOf(c: CatSummary, g: Group): string {
  if (g === "type") return c.type;
  if (g === "count") return String(c.traitCount);
  return c.traits[g] ?? NONE;
}

export function matches(c: CatSummary, f: FilterState, except?: Group): boolean {
  if (f.listed && !c.listing) return false;
  for (const g of GROUPS) {
    if (g === except) continue;
    const s = f.sel[g];
    if (s.size && !s.has(valueOf(c, g))) return false;
  }
  return true;
}

/** per group, per value: how many cats would match if that value were selected (faceted counts) */
export function facetCounts(cats: readonly CatSummary[], f: FilterState): Record<Group, Map<string, number>> {
  const out = Object.fromEntries(GROUPS.map((g) => [g, new Map<string, number>()])) as Record<Group, Map<string, number>>;
  for (const c of cats) {
    for (const g of GROUPS) {
      const v = valueOf(c, g);
      const m = out[g];
      if (!m.has(v)) m.set(v, 0);
      if (matches(c, f, g)) m.set(v, m.get(v)! + 1);
    }
  }
  return out;
}

// The API's Listing has no timestamp yet; the fixtures add `at`. Without it, "recently listed"
// falls back to the highest numbers first. (Proposed API addition: Listing.at.)
type ListingAt = Listing & { at?: number };
const listedAt = (c: CatSummary) => (c.listing as ListingAt | null)?.at ?? -1;
const price = (c: CatSummary) => (c.listing ? BigInt(c.listing.price) : null);

export function sortCats(cats: CatSummary[], key: SortKey): CatSummary[] {
  const byId = (a: CatSummary, b: CatSummary) => a.id - b.id;
  const cmpPrice = (dir: 1 | -1) => (a: CatSummary, b: CatSummary) => {
    const pa = price(a), pb = price(b);
    if (pa === null && pb === null) return byId(a, b);
    if (pa === null) return 1;
    if (pb === null) return -1;
    return pa === pb ? byId(a, b) : (pa < pb ? -dir : dir);
  };
  switch (key) {
    case "id": return cats.sort(byId);
    case "price-asc": return cats.sort(cmpPrice(1));
    case "price-desc": return cats.sort(cmpPrice(-1));
    case "rarity": return cats.sort((a, b) => a.rank - b.rank || byId(a, b));
    case "listed-recent": return cats.sort((a, b) => (!!b.listing === !!a.listing ? listedAt(b) - listedAt(a) || b.id - a.id : a.listing ? -1 : 1));
    case "sale-recent": return cats.sort((a, b) => (b.lastSale?.at ?? -1) - (a.lastSale?.at ?? -1) || byId(a, b));
  }
}

export function readParams(p: URLSearchParams): FilterState {
  const sel = emptySel();
  for (const g of GROUPS) for (const v of p.getAll(g).flatMap((x) => x.split(","))) if (v) sel[g].add(v);
  const sort = SORTS.some((s) => s.key === p.get("sort")) ? (p.get("sort") as SortKey) : "id";
  return { sel, listed: p.get("listed") === "1", sort };
}

export function writeParams(f: FilterState): string {
  const p = new URLSearchParams();
  for (const g of GROUPS) if (f.sel[g].size) p.set(g, [...f.sel[g]].join(","));
  if (f.listed) p.set("listed", "1");
  if (f.sort !== "id") p.set("sort", f.sort);
  const s = p.toString();
  return s ? `?${s}` : "";
}
