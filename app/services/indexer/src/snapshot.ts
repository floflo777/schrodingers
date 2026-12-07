// A snapshot freezes what the API serves for one indexed block. It is built synchronously from the
// model (so it is internally consistent), then its documents are rendered: the hot ones eagerly
// (stats, cats, traits, first activity page), the per-cat details and older activity pages lazily on
// first request and memoized for the lifetime of the snapshot.

import type { Activity, CatDetail, CatSummary, Hex, Stats } from "../../../shared/api.ts";
import { Model, type CatState, type MintKind } from "./model.ts";
import { countTraits, rarityRanks, traitCount, type TraitCounts } from "./rarity.ts";

export const PAGE_SIZE = 50;

/** contract values read through Multicall3 at the indexed block */
export interface ChainState {
  maxSupply: number;
  bmapReserve: number;
  founderReserve: number;
  publicSupply: number;
  mintStart: number;
  maxPrice: bigint;
  pacePrice: bigint;
  targetDuration: number;
  doubling: number;
  mintWindow: number;
  bidLock: number;
  totalSupply: number;
  publicMinted: number;
  bmapMinted: number;
  founderMinted: number;
  mintOpen: boolean;
  vaultBalance: bigint;
  vaultSpendable: bigint;
  renderer: Hex;
}

interface CatFrozen {
  summary: CatSummary;
  seed: Hex;
  key: Hex;
  mintedAt: number;
  mintPrice: bigint;
  mintKind: MintKind;
  history: Activity[];      // reference to the model's append-only array, read up to historyLen
  historyLen: number;
}

export class Snapshot {
  readonly block: number;
  readonly blockTime: number;
  readonly updatedAt: number;
  readonly stats: Stats;
  readonly cats: CatSummary[];
  readonly traitCounts: TraitCounts;
  private readonly frozen: Map<number, CatFrozen>;
  private readonly activity: Activity[];   // model array, read up to activityLen
  private readonly activityLen: number;

  constructor(model: Model, chain: ChainState, block: number, blockTime: number, now = Math.floor(Date.now() / 1000)) {
    this.block = block;
    this.blockTime = blockTime;
    this.updatedAt = now;

    // only cats whose seed is known can be described (the seed is read in the same tick as the mint)
    const withArt = model.cats.filter((c): c is CatState & { seed: Hex; art: NonNullable<CatState["art"]> } => !!c && !!c.art && !!c.seed);
    const ranks = rarityRanks(withArt.map((c) => ({ id: c.id, art: c.art })));
    this.frozen = new Map();
    this.cats = withArt.map((c, i) => {
      const bid = Model.liveBid(c);
      const summary: CatSummary = {
        id: c.id,
        type: c.art.type,
        traits: { ...c.art.traits },
        traitCount: traitCount(c.art.traits),
        rank: ranks[i]!,
        bg: c.art.bg,
        listing: c.listing ? { price: c.listing.price.toString(), payee: c.listing.payee } : null,
        bid: bid ? { amount: bid.amount.toString(), bidder: bid.bidder, lockedUntil: bid.time + chain.bidLock } : null,
        lastSale: c.lastSale,
        keyTag: c.key.slice(2, 18),
      };
      this.frozen.set(c.id, {
        summary, seed: c.seed, key: c.key, mintedAt: c.mintedAt, mintPrice: c.mintPrice, mintKind: c.mintKind,
        history: c.history, historyLen: c.history.length,
      });
      return summary;
    });
    this.traitCounts = countTraits(withArt.map((c) => c.art));
    this.activity = model.activity;
    this.activityLen = model.activity.length;

    // market figures over the live listings and the recorded sales
    let floor: bigint | null = null, listed = 0;
    for (const c of model.cats) {
      if (!c?.listing) continue;
      listed++;
      if (floor === null || c.listing.price < floor) floor = c.listing.price;
    }
    let sales24h = 0, volume24h = 0n;
    for (let i = model.sales.length - 1; i >= 0; i--) {
      const s = model.sales[i]!;
      if (s.at <= blockTime - 86400) break;
      sales24h++;
      volume24h += s.price;
    }

    this.stats = {
      block,
      updatedAt: now,
      maxSupply: chain.maxSupply,
      reserved: { bmap: chain.bmapReserve, founder: chain.founderReserve },
      minted: { public: chain.publicMinted, bmap: chain.bmapMinted, founder: chain.founderMinted, total: chain.totalSupply },
      publicSupply: chain.publicSupply,
      mintStart: chain.mintStart,
      publicMinted: chain.publicMinted,
      targetDuration: chain.targetDuration,
      pacePrice: chain.pacePrice.toString(),
      maxPrice: chain.maxPrice.toString(),
      doubling: chain.doubling,
      mintWindow: chain.mintWindow,
      mintOpen: chain.mintOpen,
      vault: { balance: chain.vaultBalance.toString(), spendable: chain.vaultSpendable.toString(), punks: [...model.punks] },
      market: { floor: floor === null ? null : floor.toString(), listed, volume: model.volume.toString(), sales24h, volume24h: volume24h.toString() },
      rendererSet: model.rendererSet || BigInt(chain.renderer) !== 0n,
    };
  }

  catsDoc(): object {
    return { block: this.block, updatedAt: this.updatedAt, cats: this.cats };
  }

  traitsDoc(): object {
    return { block: this.block, updatedAt: this.updatedAt, counts: this.traitCounts };
  }

  /** CatDetail of a minted cat, null if the id is not (yet) minted. History is newest first. */
  catDetail(id: number): (CatDetail & { block: number; updatedAt: number }) | null {
    const f = this.frozen.get(id);
    if (!f) return null;
    const history: Activity[] = [];
    for (let i = f.historyLen - 1; i >= 0; i--) history.push(f.history[i]!);
    return {
      block: this.block, updatedAt: this.updatedAt,
      ...f.summary, seed: f.seed, key: f.key, mintedAt: f.mintedAt, mintPrice: f.mintPrice.toString(), mintKind: f.mintKind, history,
    };
  }

  /**
   * One page of activity, newest first: the PAGE_SIZE newest items strictly below block `before`
   * (no bound when undefined). A page never splits a block: if the 50th item's block has more items
   * they are included, so `before = last item's block` always yields the next page without gaps.
   */
  activityDoc(before?: number, kinds?: readonly string[]): object {
    const items: Activity[] = [];
    let i = this.activityLen - 1;
    if (before !== undefined) {
      // binary search: the activity array is in chain order, so blocks are non-decreasing
      let lo = 0, hi = this.activityLen;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (this.activity[mid]!.block < before) lo = mid + 1; else hi = mid;
      }
      i = lo - 1;
    }
    for (; i >= 0; i--) {
      const a = this.activity[i]!;
      if (kinds && !kinds.includes(a.kind)) continue;
      if (items.length >= PAGE_SIZE && a.block !== items[items.length - 1]!.block) break;
      items.push(a);
    }
    return { block: this.block, updatedAt: this.updatedAt, items };
  }
}
