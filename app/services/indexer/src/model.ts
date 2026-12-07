// In-memory model of the collection, built by replaying the indexed events in chain order.
// It is the single source the API documents are rendered from. After a reorg the model is thrown away
// and rebuilt from SQLite, which keeps the apply logic forward-only and simple.

import type { Activity, Hex, Sale } from "../../../shared/api.ts";
import { traitsFromSeed, type ArtTraits } from "./art.ts";

export type MintKind = "public" | "bmap" | "founder";
export type EventKind = "Minted" | "Moved" | "Listed" | "Sold" | "BidPlaced" | "BidWithdrawn" | "RendererSet" | "PunkBought";

/**
 * One decoded log. Fields are generic so every event fits one SQLite table:
 *   Minted        id, amount = price paid, key1 = key, key2 = ctx, mintKind
 *   Moved         id, key1 = fromKey, key2 = toKey
 *   Listed        id, amount = price, addr = payee
 *   Sold          id, amount = price, key1 = toKey
 *   BidPlaced     id, amount, addr = bidder, key1 = bid key
 *   BidWithdrawn  id, amount, addr = bidder
 *   RendererSet   addr = renderer
 *   PunkBought    id = punk index, amount = price, addr = caller
 */
export interface IndexedEvent {
  block: number;
  logIndex: number;
  txIndex: number;
  tx: Hex;
  at: number;               // block timestamp
  kind: EventKind;
  id: number | null;
  amount: bigint | null;
  addr: Hex | null;
  key1: Hex | null;
  key2: Hex | null;
  mintKind: MintKind | null;
}

export interface CatState {
  id: number;
  seed: Hex | null;         // null until seedOf(id) has been read
  art: ArtTraits | null;    // traitsFromSeed(seed)
  key: Hex;                 // current owner key
  usedKeys: Set<string>;    // every key the piece has left: a bid for one of them can never be accepted
  mintBlock: number;
  mintedAt: number;
  mintPrice: bigint;
  mintKind: MintKind;
  listing: { price: bigint; payee: Hex } | null;
  bid: { amount: bigint; bidder: Hex; key: Hex; time: number } | null;
  lastSale: Sale | null;
  history: Activity[];      // chronological, newest last
}

export class Model {
  /** dense by id: ids are sequential from 0 */
  readonly cats: CatState[] = [];
  /** every activity, chronological (newest last) */
  readonly activity: Activity[] = [];
  readonly punks: number[] = [];
  readonly sales: Array<{ at: number; price: bigint }> = [];
  rendererSet = false;
  volume = 0n;

  /**
   * Applies events in chain order. `events` must hold whole transactions (the indexer always passes
   * whole blocks), because a Moved is classified by looking at what follows it in the same transaction.
   */
  apply(events: IndexedEvent[]): void {
    for (let i = 0; i < events.length; i++) {
      const e = events[i]!;
      switch (e.kind) {
        case "Minted": this.minted(e); break;
        case "Moved": this.moved(e, nextForPiece(events, i)); break;
        case "Listed": this.listed(e); break;
        case "Sold": this.sold(e); break;
        case "BidPlaced": this.bidPlaced(e); break;
        case "BidWithdrawn": this.bidWithdrawn(e); break;
        case "RendererSet": this.rendererSet = true; break;
        case "PunkBought": this.punkBought(e); break;
      }
    }
  }

  setSeed(id: number, seed: Hex): void {
    const cat = this.cats[id];
    if (!cat || cat.seed === seed) return;
    cat.seed = seed;
    cat.art = traitsFromSeed(seed);
  }

  /** a standing bid is live while its key can still receive the piece (Collection.canReceive) */
  static liveBid(cat: CatState): CatState["bid"] {
    const b = cat.bid;
    if (!b || b.key === cat.key || cat.usedKeys.has(b.key)) return null;
    return b;
  }

  // ───────── event handlers ─────────

  private record(cat: CatState | null, a: Activity): void {
    this.activity.push(a);
    cat?.history.push(a);
  }

  private act(e: IndexedEvent, kind: Activity["kind"], price: bigint | null, actor: Hex | null): Activity {
    return { kind, id: e.id, price: price === null ? null : price.toString(), actor, tx: e.tx, block: e.block, at: e.at };
  }

  private cat(e: IndexedEvent): CatState | null {
    const cat = e.id === null ? undefined : this.cats[e.id];
    if (!cat) {
      // cannot happen for events of a consistent chain; ignore rather than corrupt the model
      console.warn(`event ${e.kind} for unknown piece ${e.id} at block ${e.block}`);
      return null;
    }
    return cat;
  }

  private minted(e: IndexedEvent): void {
    const id = e.id!;
    if (id !== this.cats.length) console.warn(`non-sequential mint id ${id}, expected ${this.cats.length}`);
    const cat: CatState = {
      id, seed: null, art: null, key: e.key1!, usedKeys: new Set(), mintBlock: e.block, mintedAt: e.at,
      mintPrice: e.amount!, mintKind: e.mintKind ?? "public", listing: null, bid: null, lastSale: null, history: [],
    };
    this.cats[id] = cat;
    this.record(cat, this.act(e, "mint", e.amount, null));
  }

  private moved(e: IndexedEvent, next: IndexedEvent | null): void {
    const cat = this.cat(e);
    if (!cat) return;
    const wasListed = cat.listing !== null;
    cat.usedKeys.add(e.key1!);
    cat.key = e.key2!;
    cat.listing = null;
    // a Moved immediately followed (same tx, same piece) by Listed or Sold is part of that action:
    // list() and acceptBid()/buy() move the piece first. Otherwise it is a plain move, which also
    // cancels a standing listing ("unlist").
    if (next && (next.kind === "Listed" || next.kind === "Sold")) return;
    this.record(cat, this.act(e, wasListed ? "unlist" : "transfer", null, null));
  }

  private listed(e: IndexedEvent): void {
    const cat = this.cat(e);
    if (!cat) return;
    cat.listing = { price: e.amount!, payee: e.addr! };
    this.record(cat, this.act(e, "list", e.amount, e.addr));
  }

  private sold(e: IndexedEvent): void {
    const cat = this.cat(e);
    if (!cat) return;
    const price = e.amount!;
    // acceptBid() sells to the standing bid: same key, same amount, and the bid is deleted.
    // buy() leaves any bid in place (it may become dead if it named the buyer's key).
    const b = cat.bid;
    let actor: Hex | null = null;
    if (b && b.key === e.key1 && b.amount === price) {
      actor = b.bidder;
      cat.bid = null;
    }
    cat.lastSale = { price: price.toString(), at: e.at, tx: e.tx };
    this.volume += price;
    this.sales.push({ at: e.at, price });
    this.record(cat, this.act(e, "sale", price, actor));
  }

  private bidPlaced(e: IndexedEvent): void {
    const cat = this.cat(e);
    if (!cat) return;
    cat.bid = { amount: e.amount!, bidder: e.addr!, key: e.key1!, time: e.at };
    this.record(cat, this.act(e, "bid", e.amount, e.addr));
  }

  private bidWithdrawn(e: IndexedEvent): void {
    const cat = this.cat(e);
    if (!cat) return;
    cat.bid = null;
    this.record(cat, this.act(e, "bidWithdrawn", e.amount, e.addr));
  }

  private punkBought(e: IndexedEvent): void {
    this.punks.push(e.id!);
    this.record(null, this.act(e, "punkBought", e.amount, e.addr));
  }
}

/** the next event of the same transaction about the same piece, if any */
function nextForPiece(events: IndexedEvent[], i: number): IndexedEvent | null {
  const e = events[i]!;
  for (let j = i + 1; j < events.length; j++) {
    const n = events[j]!;
    if (n.tx !== e.tx || n.block !== e.block) return null;
    if (n.id === e.id && n.kind !== "PunkBought") return n;
  }
  return null;
}
