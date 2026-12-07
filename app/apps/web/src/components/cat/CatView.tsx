"use client";
import Link from "next/link";
import { SELECTED_AT_MINT } from "@/data/chosen";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Activity, CatDetail, Traits } from "@shared/api";
import { CONFIG } from "@/config";
import { useCat, useStats, useTraits } from "@/lib/queries";
import { catImage } from "@/lib/art";
import { catAlt } from "@/lib/alt";
import { SLOTS, TYPE_LABEL, TYPES, traitLabel } from "@/lib/catalog";
import { ago, dateTime, eth, num, pct, shortHex } from "@/lib/format";
import { useNow } from "@/lib/now";
import { Modal, type ModalHandle } from "@/components/Modal";
import type { MarketAction } from "@/core";
import { BuyBid, HolderPanel, WithdrawBid, useChainPiece } from "@/components/flows/MarketFlows";

const KIND_LABEL: Record<Activity["kind"], string> = {
  mint: "Minted", list: "Listed", unlist: "Unlisted", sale: "Sold", bid: "Bid", bidWithdrawn: "Bid withdrawn", transfer: "Given", punkBought: "Punk bought",
};
const MINT_KIND = { public: "Public mint", bmap: "BMAP claim", founder: "Founder reserve" } as const;

export function CatView() {
  const params = useSearchParams();
  const raw = params.get("id");
  const id = raw !== null && /^\d{1,5}$/.test(raw) ? Number(raw) : null;
  const { data: cat, error, isLoading } = useCat(id);
  const { data: stats } = useStats();

  useEffect(() => { if (cat) document.title = `Cat #${cat.id} · ${CONFIG.NAME}`; }, [cat]);

  const total = stats?.minted.total;
  const prev = id !== null && id > 0 ? id - 1 : null;
  const next = id !== null && total !== undefined && id + 1 < total ? id + 1 : null;

  return (
    <div className="wrap">
      <div className="crumbs">
        <Link href="/explore">← All cats</Link>
        <nav aria-label="Neighbours">
          {prev !== null ? <Link className="btn sm plain" href={`/cat?id=${prev}`} aria-label={`Previous: cat ${prev}`}>← #{prev}</Link> : null}
          {next !== null ? <Link className="btn sm plain" href={`/cat?id=${next}`} aria-label={`Next: cat ${next}`}>#{next} →</Link> : total === undefined && id !== null ? <span className="btn sm plain ghost" aria-hidden="true">#{id + 1} →</span> : null}
        </nav>
      </div>
      {id === null ? (
        <NotFound text="This link does not name a cat." />
      ) : error ? (
        <NotFound text={error.name === "NotFoundError" ? `Cat #${id} has not been minted yet.` : "This cat could not be loaded. Try again in a moment."} />
      ) : isLoading || !cat ? (
        <div className="cat" aria-busy="true"><div className="cat-art skeleton" /><div /></div>
      ) : (
        <Detail cat={cat} total={total} />
      )}
    </div>
  );
}

function NotFound({ text }: { text: string }) {
  return <div className="empty"><p>{text}</p><Link className="btn" href="/explore">Explore the cats</Link></div>;
}

function Detail({ cat, total }: { cat: CatDetail; total: number | undefined }) {
  const { data: traits } = useTraits();
  const now = useNow();
  const dlg = useRef<ModalHandle>(null);
  const [action, setAction] = useState<MarketAction | null>(null);
  const rare = TYPES.find((t) => t.key === cat.type)?.rare;
  const n = traits ? Object.values(traits.counts.type).reduce((s, x) => s + x, 0) : 0;
  const share = (slot: keyof Traits | "type", v: string) => (traits && n ? pct((100 * (traits.counts[slot][v] ?? 0)) / n) : "…");
  const open = (a: MarketAction) => { setAction(a); dlg.current?.open(); };
  // the chain is the truth for the market (the indexer follows a few seconds behind)
  const { data: chain } = useChainPiece(cat.id);
  const listing = chain === undefined ? cat.listing : chain?.listing ? { price: chain.listing.price } : null;
  const bid = chain === undefined ? cat.bid : chain?.bid && chain.bid.acceptable ? { amount: chain.bid.amount, bidder: chain.bid.bidder } : null;
  const bidMin = bid ? (BigInt(bid.amount) * 105n) / 100n : null;

  return (
    <>
      <article className="cat" aria-labelledby="cat-title">
        <div className="cat-art"><img className="px" src={catImage(cat)} alt={catAlt(cat)} width={24} height={24} /></div>
        <div>
          <div className="cat-title">
            <h1 id="cat-title">Cat #{cat.id}</h1>
            <span className={`badge${rare ? " dark" : ""}`}>{TYPE_LABEL[cat.type]}</span>
          </div>
          <p className="soft">Rank <b className="num">{num(cat.rank)}</b><span className="of"> of {total ? num(total) : "…"}</span> · {cat.traitCount} {cat.traitCount === 1 ? "trait" : "traits"} · {MINT_KIND[cat.mintKind]}</p>
          {SELECTED_AT_MINT.has(cat.id) ? (
            <p className="selected-note" role="note"><b>Selected at mint.</b> The traits of this cat were chosen by its minter, not drawn by chance. <a href="/#faq-traits">How that happened</a></p>
          ) : null}

          <div className="box deal">
            <div className="row">
              <div>
                <span className="label">Price</span>
                {listing ? <span className="price">{eth(listing.price)}</span> : <span className="price none">Not for sale</span>}
              </div>
              {cat.lastSale ? <div className="small soft">Last sale <b className="num">{eth(cat.lastSale.price)}</b><br />{now ? ago(cat.lastSale.at, now) : ""}</div> : null}
            </div>
            <hr />
            <div className="row">
              <div>
                <span className="label">Top bid</span>
                {bid ? <span className="num"><b>{eth(bid.amount)}</b> <span className="soft small">by {shortHex(bid.bidder)}</span></span> : <span className="soft">No bid yet</span>}
              </div>
            </div>
            <div className="actions">
              {listing ? <button type="button" className="btn shadow" onClick={() => open("buy")}>Buy for {eth(listing.price)}</button> : null}
              <button type="button" className={`btn${listing ? " plain" : " shadow"}`} onClick={() => open(listing ? "bid" : "offer")}>{listing ? "Bid" : "Make offer"}</button>
            </div>
            <WithdrawBid id={cat.id} />
            {bidMin ? <p className="small soft">A new bid must be at least {eth(bidMin)} (5% above the current one). Bids stay in place for at least an hour.</p> : null}
          </div>
          <HolderPanel cat={cat} />

          <h2 className="h3">Traits</h2>
          <table className="traits">
            <caption className="sr-only">Traits of cat {cat.id} and the share of minted cats that have them</caption>
            <thead><tr><th scope="col">Slot</th><th scope="col">Value</th><th scope="col" className="r">Cats with it</th></tr></thead>
            <tbody>
              <tr><td>Type</td><td>{TYPE_LABEL[cat.type]}</td><td className="r num">{share("type", cat.type)}</td></tr>
              {SLOTS.map((s) => {
                const v = cat.traits[s.key];
                return (
                  <tr key={s.key}>
                    <td>{s.label}</td>
                    <td>{v ? <b>{traitLabel(v)}</b> : <span className="soft">None</span>}</td>
                    <td className="r num">{share(s.key, v ?? "none")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <h2 className="h3">Details</h2>
          <dl className="kv small">
            <dt>Minted</dt><dd>{dateTime(cat.mintedAt)} for {cat.mintPrice === "0" ? "free" : eth(cat.mintPrice)}</dd>
            <dt>Owner key</dt><dd className="mono" title={cat.key}>{shortHex(cat.key, 10, 8)} <span className="soft sans">(a hash: it reveals nothing about the phrase)</span></dd>
            <dt>Seed</dt><dd className="mono" title={cat.seed}>{shortHex(cat.seed, 10, 8)}</dd>
          </dl>
        </div>
      </article>

      <section className="section" aria-labelledby="history-title">
        <h2 id="history-title">History</h2>
        <p className="small soft">This cat has only ever belonged to keys drawn from a phrase, and the contract gives no way to hand it to a regular wallet.</p>
        <table className="history">
          <thead><tr><th scope="col">Event</th><th scope="col" className="r">Price</th><th scope="col">By</th><th scope="col" className="r">When</th></tr></thead>
          <tbody>
            {cat.history.map((h) => (
              <tr key={h.tx + h.kind}>
                <td><b>{KIND_LABEL[h.kind]}</b></td>
                <td className="r num">{h.price && h.price !== "0" ? eth(h.price) : "—"}</td>
                <td className="mono small">{h.actor ? <a href={`${CONFIG.EXPLORER}/address/${h.actor}`} target="_blank" rel="noopener noreferrer">{shortHex(h.actor)}</a> : "—"}</td>
                <td className="r small"><a href={`${CONFIG.EXPLORER}/tx/${h.tx}`} target="_blank" rel="noopener noreferrer" title={dateTime(h.at)}>{now ? ago(h.at, now) : dateTime(h.at)}</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <Modal ref={dlg} title={action === "buy" ? `Buy cat #${cat.id}` : action === "bid" ? `Bid on cat #${cat.id}` : `Make an offer on cat #${cat.id}`}>
        {action ? <BuyBid key={action} cat={cat} action={action} /> : null}
      </Modal>
    </>
  );
}
