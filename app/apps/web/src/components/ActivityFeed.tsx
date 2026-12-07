"use client";
import Link from "next/link";
import { useState } from "react";
import type { Activity, ActivityGroup, ActivityKind } from "@shared/api";
import { CONFIG } from "@/config";
import { useActivity } from "@/lib/queries";
import { useCatMap } from "@/lib/useCatMap";
import { useNow } from "@/lib/now";
import { catImage } from "@/lib/art";
import { ago, dateTime, eth, shortHex } from "@/lib/format";
import { PunkImg } from "./PunkImg";

// filtering is done by the indexer, so "Load older" under a filter brings 50 more of that kind
const FILTERS: { key: ActivityGroup | "all"; label: string }[] = [
  { key: "all", label: "All" },
  { key: "mint", label: "Mints" },
  { key: "list", label: "Listings" },
  { key: "sale", label: "Sales" },
  { key: "bid", label: "Bids" },
  { key: "punk", label: "Punks bought" },
];
const LABEL: Record<ActivityKind, string> = {
  mint: "Mint", list: "Listed", unlist: "Unlisted", sale: "Sale", bid: "Bid", bidWithdrawn: "Bid withdrawn", transfer: "Given", punkBought: "Punk bought",
};
const DOT: Record<ActivityKind, string> = {
  mint: "k-mint", list: "k-list", unlist: "k-other", sale: "k-sale", bid: "k-bid", bidWithdrawn: "k-other", transfer: "k-other", punkBought: "k-punk",
};

export function ActivityFeed() {
  const [filter, setFilter] = useState<ActivityGroup | "all">("all");
  const q = useActivity(filter === "all" ? undefined : filter);
  const cats = useCatMap();
  const now = useNow();
  const items = (q.data?.pages ?? []).flatMap((p) => p.items);

  return (
    <>
      <div className="chips" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" className="chip" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</button>
        ))}
      </div>
      {!q.data ? (
        <div className="grid-skeleton skeleton" aria-busy="true" />
      ) : (
        <ul className="alist">
          {items.map((a) => <Row key={a.tx + a.kind + a.id} a={a} cat={a.kind !== "punkBought" && a.id !== null ? cats.get(a.id) : undefined} now={now} />)}
        </ul>
      )}
      {q.data && items.length === 0 ? <p className="soft">Nothing of this kind yet.</p> : null}
      <div className="row-btns center">
        {q.hasNextPage ? (
          <button type="button" className="btn plain" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
            {q.isFetchingNextPage ? "Loading…" : "Load older"}
          </button>
        ) : q.data ? <span className="soft small">That is everything since the mint opened.</span> : null}
      </div>
    </>
  );
}

function Row({ a, cat, now }: { a: Activity; cat: ReturnType<ReturnType<typeof useCatMap>["get"]>; now: number }) {
  const isPunk = a.kind === "punkBought";
  const href = isPunk ? `https://cryptopunks.app/cryptopunks/details/${a.id}` : `/cat?id=${a.id}`;
  const name = isPunk ? `Punk #${a.id}` : `Cat #${a.id}`;
  const price = a.price && a.price !== "0" ? eth(a.price) : a.kind === "mint" ? "Claim" : "—";
  return (
    <li className="aitem">
      <span className="thumb" aria-hidden="true">
        {isPunk ? <PunkImg index={a.id!} /> : cat ? <img className="px" src={catImage(cat)} alt="" width={24} height={24} loading="lazy" /> : null}
      </span>
      <span className="kind kind-col"><i className={`kdot ${DOT[a.kind]}`} />{LABEL[a.kind]}</span>
      <span className="what">
        {isPunk ? <a href={href} target="_blank" rel="noopener noreferrer"><b>{name}</b></a> : <Link href={href} prefetch={false}><b>{name}</b></Link>}
        <span className="kind-inline"> · {LABEL[a.kind]}</span>
      </span>
      <span className="price num">{price}</span>
      <span className="who mono">{a.actor ? shortHex(a.actor) : ""}</span>
      <span className="when"><a href={`${CONFIG.EXPLORER}/tx/${a.tx}`} target="_blank" rel="noopener noreferrer" title={dateTime(a.at)}>{now ? ago(a.at, now) : " "}</a></span>
    </li>
  );
}
