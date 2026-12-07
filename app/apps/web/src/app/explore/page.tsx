import { pageMetadata } from "@/metadata";
import { Suspense } from "react";
import { Explore } from "@/components/explore/Explore";

export const metadata = pageMetadata({ title: "Explore", path: "/explore", description: "Every cat minted so far: filter by type and trait, sort by price or rarity, buy or make an offer." });

export default function ExplorePage() {
  return (
    <div className="wrap wide">
      <div className="page-head">
        <h1>Explore</h1>
        <p className="soft">Every cat minted so far. Filter by type and trait, sort by price or rarity, open one to buy or make an offer.</p>
      </div>
      <Suspense fallback={<div className="grid-skeleton skeleton" aria-busy="true" />}>
        <Explore />
      </Suspense>
    </div>
  );
}
