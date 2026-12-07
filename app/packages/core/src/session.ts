// A loaded phrase. Only the seed is kept (the phrase itself is dropped as soon as the seed is
// derived), together with caches of derived fingerprints and of used mint keys. Port of the
// "phrase", "key index rule" and "piece state" parts of the first single-file page.

import { col, readPieceStates, whereOf, type CoreConfig, type PieceState } from "./collection.ts";
import { CoreError } from "./errors.ts";
import { flag, normalizeAddress, word, type Hex } from "./hex.ts";
import type { Journal } from "./journal.ts";
import { masterSeed, seedTag } from "./phrase.ts";
import { readAll, type BatchReader } from "./reader.ts";
import { findOwnedKeys, fingerprint, MAX_KEY_INDEX, mintContext, nextKeyIndex, pieceContext, type OwnedKey, type Where } from "./wots.ts";

/** called between derivations so a long search can yield to the UI (e.g. `() => new Promise(r => setTimeout(r))`) */
export type Tick = () => Promise<void>;

/** keys of one mint context by index, and whether the chain marks each as used */
interface MintKeys { fps: Hex[]; used: boolean[] }
/** unused indexes in a row after which the walk of a mint context stops (same margin as discovery's mintGap) */
const MINT_GAP = 16;

export class Session {
  readonly seed: Hex;
  /** public tag of the seed (journal and local memory), reveals nothing about it */
  readonly tag: Hex;
  readonly cfg: CoreConfig;
  readonly where: Where;
  private readonly derived = new Map<string, Hex>();
  /** mint (or founder) context -> fingerprints of the seed already used there, in index order */
  private readonly mintKeys = new Map<string, MintKeys>();
  /** mint keys sent in a transaction not yet seen on chain, so a second mint never reuses one */
  private readonly pendingMint = new Set<string>();
  private readonly contextsChecked = new Set<string>();
  private closed = false;

  private constructor(seed: Hex, cfg: CoreConfig) {
    this.seed = seed;
    this.tag = seedTag(seed);
    this.cfg = cfg;
    this.where = whereOf(cfg);
  }

  /**
   * Validates the phrase and opens a session. `createdHere`: the phrase was just generated and
   * verified on this device, so this device's journal is complete for it (journal.markSeed).
   */
  static open(phrase: string, cfg: CoreConfig, opts: { journal?: Journal; createdHere?: boolean } = {}): Session {
    const s = new Session(masterSeed(phrase), cfg);
    if (opts.createdHere && opts.journal) opts.journal.markSeed(s.tag);
    return s;
  }

  /** a session from a known seed (tools and tests) */
  static fromSeed(seed: Hex, cfg: CoreConfig): Session {
    return new Session(seed, cfg);
  }

  get isOpen(): boolean {
    return !this.closed;
  }

  /** drops the caches; the session must not be used afterwards */
  close(): void {
    this.closed = true;
    this.derived.clear();
    this.mintKeys.clear();
    this.contextsChecked.clear();
  }

  private live(): void {
    if (this.closed) throw new CoreError("SESSION_CHANGED", "The phrase was removed.");
  }

  /** fingerprint of key n in ctx, cached for the session */
  derive = (seed: string, ctx: string, n: number): Hex => {
    if (seed !== this.seed) return fingerprint(seed, ctx, n);
    const k = ctx + ":" + n;
    let fp = this.derived.get(k);
    if (!fp) {
      fp = fingerprint(this.seed, ctx, n);
      this.derived.set(k, fp);
    }
    return fp;
  };

  key(ctx: string, n: number): Hex {
    return this.derive(this.seed, ctx, n);
  }

  /** refuses to go further if the contract does not compute the same context as this code */
  async sameContext(reader: BatchReader, local: Hex, functionName: string, args: readonly unknown[]): Promise<Hex> {
    if (this.contextsChecked.has(local)) return local;
    const [onChain] = await readAll(reader, [col(this.cfg, functionName, args)]);
    if (word(onChain!, 0) !== local) {
      throw new CoreError("CONTEXT_MISMATCH", "The contract does not compute the same key context as this app. The configuration does not match the contract; nothing will be done.");
    }
    this.contextsChecked.add(local);
    return local;
  }

  /**
   * Next mint key for `account`: first n not marked by mintKeyUsed in its mint context. The key is
   * built for that exact account: a mint sent from another account would give a stuck piece.
   */
  async nextMintKey(reader: BatchReader, account: string): Promise<OwnedKey> {
    this.live();
    const a = normalizeAddress(account);
    const ctx = await this.sameContext(reader, mintContext(this.where, a), "mintContext", [a]);
    return nextKeyIndex({
      seed: this.seed, ctx, derive: this.derive,
      isTaken: async (fp) => this.pendingMint.has(fp) || flag((await readAll(reader, [col(this.cfg, "mintKeyUsed", [ctx, fp])]))[0]!),
    });
  }

  /** a mint with this key is on its way: the next mint of the session takes the following key */
  markMintPending(fp: string, sent = true): void {
    if (sent) this.pendingMint.add(fp); else this.pendingMint.delete(fp);
  }

  /** Next key for a piece: first n whose fingerprint can still receive it (canReceive). */
  async nextPieceKey(reader: BatchReader, id: number): Promise<OwnedKey> {
    this.live();
    const ctx = await this.sameContext(reader, pieceContext(this.where, id), "receivingContext", [BigInt(id)]);
    return nextKeyIndex({
      seed: this.seed, ctx, derive: this.derive,
      isTaken: async (fp) => !flag((await readAll(reader, [col(this.cfg, "canReceive", [BigInt(id), fp])]))[0]!),
    });
  }

  /**
   * The keys of the seed in mint (or founder) contexts, in index order, with which ones were used on
   * chain. Asked in doubling batches (4, 8, … 128) so that an account that minted a hundred pieces
   * does not cost a hundred round trips. Kept for the session.
   *
   * An index can stay unused for ever (its mint was sent, then cancelled or dropped, and the next
   * mints took the following indexes), so the walk only stops after MINT_GAP unused indexes in a row.
   * It once stopped at the first unused one: every cat minted after such a hole looked like it was
   * not held by its own phrase, and could not be listed.
   */
  async usedMintKeys(reader: BatchReader, ctxs: readonly string[], tick?: Tick): Promise<void> {
    type P = { ctx: string; keys: MintKeys; from: number; batch: Hex[] };
    let pending: P[] = ctxs.map((ctx) => {
      let keys = this.mintKeys.get(ctx);
      if (!keys) {
        keys = { fps: [], used: [] };
        this.mintKeys.set(ctx, keys);
      }
      // start again right after the last index known as used: later mints may have filled what follows
      return { ctx, keys, from: keys.used.lastIndexOf(true) + 1, batch: [] };
    });
    for (let size = 4; pending.length; size = Math.min(2 * size, 128)) {
      for (const p of pending) {
        p.batch = [];
        for (let n = p.from; n < Math.min(p.from + size, MAX_KEY_INDEX); n++) {
          p.batch.push(p.keys.fps[n] ?? (p.keys.fps[n] = this.key(p.ctx, n)));
          if (tick) await tick();
        }
      }
      const used = (await readAll(reader, pending.flatMap((p) => p.batch.map((fp) => col(this.cfg, "mintKeyUsed", [p.ctx, fp]))))).map(flag);
      let k = 0;
      pending = pending.filter((p) => {
        for (let b = 0; b < p.batch.length; b++) p.keys.used[p.from + b] = used[k + b] === true;
        k += p.batch.length;
        p.from += p.batch.length;
        const unusedTail = p.from - 1 - p.keys.used.lastIndexOf(true, p.from - 1);
        return p.batch.length > 0 && unusedTail < MINT_GAP && p.from < MAX_KEY_INDEX;
      });
    }
  }

  /** the used mint keys known so far in a context (filled by usedMintKeys) */
  knownMintKeys(ctx: string): readonly Hex[] {
    const keys = this.mintKeys.get(ctx);
    return keys ? keys.fps.filter((_, n) => keys.used[n] === true) : [];
  }

  /** among these pieces { id, ctx, key }, which ones are held by a key of the seed (aligned array) */
  /**
   * `hints` (piece id -> key index, e.g. from confirmOwnership) are checked locally first: a hint
   * whose derived key is the current key settles the piece without any chain query.
   */
  async ownership(reader: BatchReader, list: readonly { id: number; ctx: Hex; key: Hex }[], tick?: Tick, hints?: ReadonlyMap<number, number>): Promise<(OwnedKey | null)[]> {
    this.live();
    const out: (OwnedKey | null)[] = new Array(list.length).fill(null);
    const moved: number[] = [];
    const still: number[] = [];
    list.forEach((p, i) => {
      const h = hints?.get(p.id);
      if (h !== undefined && this.key(p.ctx, h) === p.key) out[i] = { n: h, fingerprint: p.key };
      else (p.ctx === pieceContext(this.where, p.id) ? moved : still).push(i);
    });
    // a piece that never moved holds a mint key, so it is marked in mintKeyUsed if it is ours
    // the index of a key in its mint context: only indexes marked as used on chain count
    const known = (p: { ctx: Hex; key: Hex }) => {
      const keys = this.mintKeys.get(p.ctx);
      const n = keys ? keys.fps.indexOf(p.key) : -1;
      return n >= 0 && keys!.used[n] === true ? n : -1;
    };
    await this.usedMintKeys(reader, [...new Set(still.filter((i) => known(list[i]!) < 0).map((i) => list[i]!.ctx))], tick);
    for (const i of still) {
      const n = known(list[i]!);
      if (n >= 0) out[i] = { n, fingerprint: list[i]!.key };
    }
    const found = await findOwnedKeys({
      seed: this.seed, derive: this.derive, tick: tick ?? null,
      pieces: moved.map((i) => ({ id: list[i]!.id, ctx: list[i]!.ctx, currentKey: list[i]!.key })),
      areUsed: async (asks) => (await readAll(reader, asks.map((a) => col(this.cfg, "keyUsed", [BigInt(a.id!), a.fingerprint])))).map(flag),
    });
    moved.forEach((i, k) => {
      out[i] = found[k] ?? null;
    });
    return out;
  }

  /** reads pieces and fills `own` with the phrase's key that holds each one (or null) */
  async readPieces(reader: BatchReader, ids: readonly number[], tick?: Tick, hints?: ReadonlyMap<number, number>): Promise<(PieceState | null)[]> {
    const list = await readPieceStates(reader, this.cfg, ids);
    const live = list.filter((p): p is PieceState => !!p);
    const owns = await this.ownership(reader, live, tick, hints);
    live.forEach((p, i) => {
      p.own = owns[i] ?? null;
    });
    return list;
  }

  async readPiece(reader: BatchReader, id: number): Promise<PieceState | null> {
    return (await this.readPieces(reader, [id]))[0] ?? null;
  }
}
