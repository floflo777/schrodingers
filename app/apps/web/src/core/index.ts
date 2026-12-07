import type { Address } from "viem";
import type { CatSummary, Hex } from "@shared/api";

// The seam between the site and app/packages/core (WOTS keys, phrase, signing journal, calldata
// builders, ownership discovery). The site only talks to `core` below. Until packages/core exists,
// `core.available` is false and the pages show the explanations with the flows disabled.
//
// To plug it in: implement CoreAdapter in src/core/adapter.ts on top of packages/core
// (import through a tsconfig alias, e.g. "@core/*": ["../../packages/core/src/*"]) and replace the
// placeholder export at the bottom of this file. The UI for each flow lives in this app
// (src/components/flows/*), drawing on these functions; packages/core stays framework-free.
//
// Safety rules that the adapter must keep (same as the first single-file page): the phrase and any secret stay in
// memory in this tab, never in storage and never in a request; a key never signs two different
// messages (the journal is checked and written BEFORE a signature leaves the page); ownership is
// found by matching keyTag locally, then confirmed with keyOf(id) over RPC.

export type MarketAction = "buy" | "bid" | "offer";

/** an unlocked phrase in this tab; `tag` is a short non-secret fingerprint to show the user */
export interface PhraseSession { readonly tag: string }

export interface TxRequest { to: Address; data: Hex; value?: bigint }

export interface CoreAdapter {
  readonly available: boolean;

  // phrase lifecycle
  createPhrase(): string[];                               // 24 fresh words
  checkPhrase(text: string): { ok: true; words: string[] } | { ok: false; error: string };
  open(words: string[]): Promise<PhraseSession>;
  forget(): void;
  session(): PhraseSession | null;

  // minting (value is filled by the page from the live price + margin)
  mintTx(s: PhraseSession, minter: Address): Promise<TxRequest>;
  bmapClaimTx(s: PhraseSession, bmapId: number): Promise<TxRequest>;

  // buying and bidding: the cat will move to a fresh receiving key of the phrase
  buyTx(s: PhraseSession, catId: number, price: bigint): Promise<TxRequest>;
  bidTx(s: PhraseSession, catId: number, amount: bigint): Promise<TxRequest>;

  // signed actions (consume the cat's current key)
  transferTx(s: PhraseSession, catId: number, receivingCode: string): Promise<TxRequest>;
  listTx(s: PhraseSession, catId: number, price: bigint, payee: Address): Promise<TxRequest>;
  acceptBidTx(s: PhraseSession, catId: number, minPrice: bigint, payee: Address): Promise<TxRequest>;
  receivingCode(s: PhraseSession, catId: number): Promise<string>;

  // ownership discovery over the indexer's cat list, confirmed on chain
  findMine(s: PhraseSession, cats: readonly CatSummary[], onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<number[]>;

  // signing journal backup (contains no secret)
  exportJournal(): string;
  importJournal(text: string): { added: number };

  /** opens the right flow for a market button on the cat page */
  startMarketAction(action: MarketAction, catId: number): void;
}

const unavailable = (): never => { throw new Error("packages/core is not plugged in yet"); };

/** placeholder until packages/core lands: every flow is disabled */
export const core: CoreAdapter = {
  available: true, // mint, my cats and journal flows are live (src/core/runtime.tsx + components/flows); market actions not yet
  createPhrase: unavailable, checkPhrase: unavailable, open: unavailable, forget: () => {}, session: () => null,
  mintTx: unavailable, bmapClaimTx: unavailable, buyTx: unavailable, bidTx: unavailable,
  transferTx: unavailable, listTx: unavailable, acceptBidTx: unavailable, receivingCode: unavailable,
  findMine: unavailable, exportJournal: unavailable, importJournal: unavailable,
  startMarketAction: () => {},
};
