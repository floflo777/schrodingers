"use client";
import { useMemo } from "react";
import { useCats } from "@/lib/queries";
import { num } from "@/lib/format";
import { CatTile } from "./CatTile";
import { TileShells } from "./TileSkeleton";

/** the cheapest listings: six tiles, so the grid splits evenly at 6, 3 and 2 columns */
export function MarketTeaser() {
  const { data } = useCats();
  const cheapest = useMemo(() => (data?.cats ?? [])
    .filter((c) => c.listing)
    .sort((a, b) => (BigInt(a.listing!.price) < BigInt(b.listing!.price) ? -1 : 1))
    .slice(0, 6), [data]);
  if (!data) return <TileShells n={6} className="teaser" label="Loading listings" />;
  if (!cheapest.length) return <p className="soft">No cat is listed right now.</p>;
  return (
    <ul className="teaser" aria-label="Cheapest listed cats">
      {cheapest.map((c) => <li key={c.id}><CatTile cat={c} sub={`rank ${num(c.rank)}`} /></li>)}
    </ul>
  );
}
