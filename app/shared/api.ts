// JSON API served by services/indexer and consumed by apps/web. Amounts are wei as decimal strings.
// Every response carries `block` (last indexed block) and `updatedAt` (unix seconds).

export type Wei = string;
export type Hex = `0x${string}`;

/** The six types, like the CryptoPunks types. Counts are targets, see packages/art. */
export type CatType = "ginger" | "grey" | "white" | "zombie" | "alien" | "schrodinger";

/** One value per slot or null. Slots never overlap on the pixel grid (see slots.py of the original Python generator). */
export interface Traits {
  head: string | null;   // ear shape, tuft or headwear
  eyes: string | null;   // eyewear or eye expression
  mouth: string | null;
  neck: string | null;
  mark: string | null;
  coat: string | null;   // e.g. "scruffy" (rare)
}

export interface Listing { price: Wei; payee: Hex }
export interface Bid { amount: Wei; bidder: Hex; lockedUntil: number }
export interface Sale { price: Wei; at: number; tx: Hex }

export interface CatSummary {
  id: number;
  type: CatType;
  traits: Traits;
  traitCount: number;        // 0..6
  rank: number;              // 1 = rarest, statistical rarity over minted cats
  bg: number;                // background index 0..2
  listing: Listing | null;
  bid: Bid | null;
  lastSale: Sale | null;
  keyTag: string;            // first 8 bytes of the current owner key, hex without 0x: the browser matches
                             // its own keys locally and confirms on chain, so no key ever goes to the server
}

export interface CatDetail extends CatSummary {
  seed: Hex;
  key: Hex;                  // current owner key (a hash, reveals nothing)
  mintedAt: number;
  mintPrice: Wei;
  mintKind: "public" | "bmap" | "founder";
  history: Activity[];
}

export type ActivityKind = "mint" | "list" | "unlist" | "sale" | "bid" | "bidWithdrawn" | "transfer" | "punkBought";
export interface Activity {
  kind: ActivityKind;
  id: number | null;         // cat id, or punk index for punkBought
  price: Wei | null;
  actor: Hex | null;         // payee, bidder or caller when known
  tx: Hex;
  block: number;
  at: number;
}

export interface Stats {
  block: number;
  updatedAt: number;
  maxSupply: number;         // 10000
  reserved: { bmap: number; founder: number };
  minted: { public: number; bmap: number; founder: number; total: number };
  publicSupply: number;
  // Price inputs: the browser recomputes price() from these, exactly as the contract (target pace:
  // PACE_PRICE when on schedule, doubling every `doubling` mints ahead, halving every `doubling` behind).
  mintStart: number;         // unix seconds
  publicMinted: number;      // same as minted.public
  targetDuration: number;    // seconds, 86400: the public supply minted at an even pace over this
  pacePrice: Wei;            // price when exactly on pace (0.02 ETH)
  maxPrice: Wei;             // cap (1 ETH)
  doubling: number;          // mints ahead of schedule per price doubling (150)
  mintWindow: number;        // seconds after mintStart the public mint stays open (172800)
  mintOpen: boolean;         // mintOpen() at `block`
  vault: { balance: Wei; spendable: Wei; punks: number[] };
  market: { floor: Wei | null; listed: number; volume: Wei; sales24h: number; volume24h: Wei };
  rendererSet: boolean;
}

/** The cheapest punk the vault could buy: on public sale on the CryptoPunks contract, by its owner. Followed on
 *  the chain every few minutes, outside the index; every field is null until the first read, and punk and
 *  price are null when no punk is on public sale. */
export interface PunkFloor { punk: number | null; price: Wei | null; block: number | null; updatedAt: number | null }

/** Activity filters, applied by the indexer so every page holds 50 items of the chosen kind. */
export const ACTIVITY_GROUPS = {
  mint: ["mint"], list: ["list", "unlist"], sale: ["sale"], bid: ["bid", "bidWithdrawn"], punk: ["punkBought"],
} as const satisfies Record<string, readonly ActivityKind[]>;
export type ActivityGroup = keyof typeof ACTIVITY_GROUPS;

/** GET /api/stats.json                 Stats
 *  GET /api/cats.json                  { block, updatedAt, cats: CatSummary[] }   all minted cats, client-side filters
 *  GET /api/cat/{id}.json              CatDetail
 *  GET /api/activity.json?before=block&kind=group { block, updatedAt, items: Activity[] }  newest first, 50 per page,
 *                                      both parameters optional, group one of ACTIVITY_GROUPS
 *  GET /api/traits.json                { block, updatedAt, counts: Record<keyof Traits | "type", Record<string, number>> }
 *  GET /api/punk-floor.json            PunkFloor
 *  Privacy rule: the browser never sends a key, a phrase-derived value or an id list tied to a phrase. */
export {};
