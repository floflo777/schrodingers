import type { Activity, ActivityGroup, CatDetail, CatSummary, PunkFloor, Stats, Traits } from "@shared/api";

// Response envelopes of the JSON API documented in app/shared/api.ts.

export interface Envelope { block: number; updatedAt: number }
export interface CatsResponse extends Envelope { cats: CatSummary[] }
export interface ActivityPage extends Envelope { items: Activity[] }
export interface TraitCounts extends Envelope { counts: Record<keyof Traits | "type", Record<string, number>> }

/**
 * Everything the site reads about the collection as a whole. Two implementations:
 * `http.ts` (the indexer, production) and `fixtures.ts` (a simulated collection for development).
 * Per-user data never goes through here: it is derived in the browser (packages/core) and confirmed
 * over RPC, so no key or phrase-derived value is ever sent to the server.
 */
export interface DataSource {
  stats(): Promise<Stats>;
  cats(): Promise<CatsResponse>;
  cat(id: number): Promise<CatDetail>;
  /** newest first, 50 per page; `before` is a block number (exclusive) */
  activity(before?: number, kind?: ActivityGroup): Promise<ActivityPage>;
  traits(): Promise<TraitCounts>;
  /** the cheapest punk the vault could buy */
  punkFloor(): Promise<PunkFloor>;
}

export class NotFoundError extends Error {
  constructor(what: string) { super(`${what} not found`); this.name = "NotFoundError"; }
}
