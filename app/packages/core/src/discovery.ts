// Finding the pieces of a phrase.
//
// 1. matchKeyTags (no network): the indexer publishes, per cat, `keyTag` = the first 8 bytes of its
//    current owner key. The browser derives candidate keys of the phrase locally and matches tags, so
//    no key, phrase-derived value or phrase-linked id list leaves the device.
// 2. confirmOwnership: reads keyOf(id) and signingContext(id) of the candidates (by id only, no key
//    sent) and keeps those whose current key is exactly the derived key in the right context.
// 3. fullScan: the old page's "complete search" over the whole collection through the chain
//    (Multicall3 batches), for when the indexer is unavailable. It does send fingerprints to the RPC
//    (keyUsed / mintKeyUsed), like the old page.

import { col, type CoreConfig } from "./collection.ts";
import { CoreError } from "./errors.ts";
import { flag, normalizeAddress, word, wordInt, ZERO32, type Hex } from "./hex.ts";
import { readAll, type BatchReader, type ReadCall } from "./reader.ts";
import type { Session, Tick } from "./session.ts";
import { founderContext, MAX_KEY_INDEX, mintContext, pieceContext } from "./wots.ts";

export interface TaggedCat {
  id: number;
  /** first 8 bytes of the current owner key, 16 hex digits without 0x (CatSummary.keyTag) */
  keyTag: string;
}

export type CandidateKind = "mint" | "founder" | "piece";

export interface KeyCandidate {
  id: number;
  kind: CandidateKind;
  /** context of the matching key, i.e. the expected signingContext(id) */
  ctx: Hex;
  n: number;
  fingerprint: Hex;
}

export const keyTagOf = (key: string): string => key.slice(2, 18).toLowerCase();

export interface MatchOptions {
  session: Session;
  cats: readonly TaggedCat[];
  /** accounts that minted or claimed BMAP pieces with this phrase (connected wallet + remembered ones) */
  mintAccounts?: readonly string[];
  /** founder slots to try (key 0 of each slot's founder context) */
  founderSlots?: readonly number[];
  /**
   * In a mint context, keys are used in index order; the walk continues until `mintGap` consecutive
   * indexes match no cat (a piece minted then sold leaves a gap). Default 16.
   */
  mintGap?: number;
  /** key indexes tried in each piece's own context (a holder's key index grows at each list, cancel or rotation). Default 2. */
  pieceDepth?: number;
  /** pieces this device knows (local memory) get a deeper search, `deepDepth` indexes (default 16) */
  deepIds?: readonly number[];
  deepDepth?: number;
  /** restrict the piece-context search to these ids (default: every cat) */
  pieceIds?: readonly number[];
  tick?: Tick;
  signal?: AbortSignal;
  /** derivations done / planned (the plan grows when a mint context keeps matching) */
  onProgress?: (done: number, planned: number) => void;
}

/**
 * Local matching of derived keys against key tags. Cost: one fingerprint (~1,000 keccak, a few ms)
 * per derivation, about `cats.length * pieceDepth` derivations for the piece contexts: run it in a
 * worker for a full collection. Returns candidates; confirm them with confirmOwnership.
 */
export async function matchKeyTags(o: MatchOptions): Promise<KeyCandidate[]> {
  const { session } = o;
  const byTag = new Map<string, number[]>();
  for (const c of o.cats) {
    const t = String(c.keyTag).toLowerCase().replace(/^0x/, "");
    if (!/^[0-9a-f]{16}$/.test(t)) continue;
    const list = byTag.get(t);
    if (list) list.push(c.id);
    else byTag.set(t, [c.id]);
  }
  const out: KeyCandidate[] = [];
  const mintGap = o.mintGap ?? 16;
  const pieceDepth = o.pieceDepth ?? 2;
  const deep = new Set(o.deepIds ?? []);
  const deepDepth = o.deepDepth ?? 16;
  const pieceIds = o.pieceIds ?? o.cats.map((c) => c.id);
  const mintAccounts = [...new Set((o.mintAccounts ?? []).map((a) => normalizeAddress(a)))];
  const founderSlots = o.founderSlots ?? [];
  let done = 0;
  let planned = mintAccounts.length * mintGap + founderSlots.length + pieceIds.reduce((s, id) => s + (deep.has(id) ? Math.max(deepDepth, pieceDepth) : pieceDepth), 0);
  const step = async () => {
    if (o.signal?.aborted) throw new CoreError("ABORTED", "Search stopped.");
    done++;
    o.onProgress?.(done, planned);
    if (o.tick) await o.tick();
  };
  const hit = (kind: CandidateKind, ctx: Hex, n: number, fp: Hex, only?: number) => {
    let found = false;
    for (const id of byTag.get(keyTagOf(fp)) ?? []) {
      if (only !== undefined && id !== only) continue;
      out.push({ id, kind, ctx, n, fingerprint: fp });
      found = true;
    }
    return found;
  };

  for (const account of mintAccounts) {
    const ctx = mintContext(session.where, account);
    let last = -1;
    for (let n = 0; n <= last + mintGap && n < MAX_KEY_INDEX; n++) {
      if (hit("mint", ctx, n, session.key(ctx, n))) {
        planned += n - last;
        last = n;
      }
      await step();
    }
  }
  for (const slot of founderSlots) {
    const ctx = founderContext(session.where, slot);
    hit("founder", ctx, 0, session.key(ctx, 0));
    await step();
  }
  for (const id of pieceIds) {
    const ctx = pieceContext(session.where, id);
    const depth = deep.has(id) ? Math.max(deepDepth, pieceDepth) : pieceDepth;
    for (let n = 0; n < depth; n++) {
      const found = hit("piece", ctx, n, session.key(ctx, n), id);
      await step();
      if (found) break;
    }
  }
  return out;
}

export interface OwnedPiece {
  id: number;
  n: number;
  ctx: Hex;
  fingerprint: Hex;
}

/**
 * Confirms candidates on chain: keyOf(id) must be the derived key and signingContext(id) its context.
 * Reads by id only. Duplicated ids (tag collisions) are resolved by the exact key.
 */
export async function confirmOwnership(reader: BatchReader, cfg: CoreConfig, candidates: readonly KeyCandidate[]): Promise<OwnedPiece[]> {
  const ids = [...new Set(candidates.map((c) => c.id))];
  if (!ids.length) return [];
  const res = await readAll(reader, ids.flatMap((id) => [col(cfg, "keyOf", [BigInt(id)]), col(cfg, "signingContext", [BigInt(id)])]));
  const chain = new Map(ids.map((id, i) => [id, { key: word(res[2 * i]!, 0), ctx: word(res[2 * i + 1]!, 0) }]));
  const out: OwnedPiece[] = [];
  const seen = new Set<number>();
  for (const c of candidates) {
    const s = chain.get(c.id)!;
    if (seen.has(c.id) || s.key !== c.fingerprint || s.ctx !== c.ctx) continue;
    seen.add(c.id);
    out.push({ id: c.id, n: c.n, ctx: c.ctx, fingerprint: c.fingerprint });
  }
  return out.sort((a, b) => a.id - b.id);
}

/** key index hints for Session.readPieces / ownership, from confirmed pieces */
export const ownershipHints = (owned: readonly OwnedPiece[]): Map<number, number> => new Map(owned.map((o) => [o.id, o.n]));

export interface FullScanOptions {
  session: Session;
  reader: BatchReader;
  /** totalSupply; read (and the context rule checked on chain) when omitted */
  total?: number;
  /** pieces read per batch (keyOf + mintCtx), the old SCAN_CHUNK */
  chunk?: number;
  /** follow-up questions per batch */
  followBatch?: number;
  tick?: Tick;
  signal?: AbortSignal;
  onProgress?: (examined: number, total: number) => void;
}

/**
 * Walks the whole collection. One batch reads keyOf and mintCtx of a run of pieces; the questions
 * these answers open are grouped in other batches. A piece that never moved (mintCtx non-zero) can
 * only belong to a mint key of its minter: one derivation walk per mint context suffices. A piece that
 * moved needs a derivation in its own context. A key index advances while the chain says the previous
 * key has served. Returns the ids found (sorted), or throws ABORTED when `signal` fires.
 */
export async function fullScan(o: FullScanOptions): Promise<number[]> {
  const { session, reader } = o;
  const cfg = session.cfg;
  const chunk = o.chunk ?? 500;
  const followBatch = o.followBatch ?? 700;
  let total = o.total;
  if (total === undefined) {
    const [ts, rc] = await readAll(reader, [col(cfg, "totalSupply"), col(cfg, "receivingContext", [0n])]);
    if (word(rc!, 0) !== pieceContext(session.where, 0)) {
      throw new CoreError("CONTEXT_MISMATCH", "The contract does not compute the same key context as this app. The configuration does not match the contract.");
    }
    total = Number(wordInt(ts!, 0));
  }
  const aborted = () => o.signal?.aborted === true;
  const stop = () => new CoreError("ABORTED", "Search stopped.");
  const found: number[] = [];
  type MintState = { fps: Hex[]; open: boolean; waiting: { id: number; key: Hex }[] };
  const mintCtxs = new Map<string, MintState>();
  type Follow = { call: ReadCall; done: (used: boolean, next: Follow[]) => void };
  const follow: Follow[] = [];
  let work = 0;
  const breathe = async () => {
    if (o.tick && ++work % 8 === 0) await o.tick();
  };

  const askPiece = (id: number, key: Hex, n: number, next: Follow[]) => {
    const fp = session.key(pieceContext(session.where, id), n);
    if (fp === key) {
      found.push(id);
      return;
    }
    next.push({
      call: col(cfg, "keyUsed", [BigInt(id), fp]),
      done: (used, nx) => {
        if (used && n + 1 < MAX_KEY_INDEX) askPiece(id, key, n + 1, nx);
      },
    });
  };
  const askMint = (ctx: Hex, st: MintState, next: Follow[]) => {
    const fp = st.fps[st.fps.length - 1]!;
    next.push({
      call: col(cfg, "mintKeyUsed", [ctx, fp]),
      done: (used, nx) => {
        if (!used || st.fps.length >= MAX_KEY_INDEX) {
          st.open = false;
          st.waiting = [];
          return;
        }
        const more = session.key(ctx, st.fps.length);
        st.fps.push(more);
        st.waiting = st.waiting.filter((p) => {
          if (p.key === more) {
            found.push(p.id);
            return false;
          }
          return true;
        });
        askMint(ctx, st, nx);
      },
    });
  };
  // open questions wait until there are enough of them to fill a batch
  const flush = async (keep: number) => {
    while (follow.length > keep) {
      if (aborted()) throw stop();
      const batch = follow.splice(0, followBatch);
      const res = await readAll(reader, batch.map((f) => f.call));
      batch.forEach((f, i) => f.done(flag(res[i]!), follow));
    }
  };

  for (let start = 0; start < total; start += chunk) {
    if (aborted()) throw stop();
    o.onProgress?.(start, total);
    const ids = Array.from({ length: Math.min(chunk, total - start) }, (_, i) => start + i);
    const res = await readAll(reader, ids.flatMap((id) => [col(cfg, "keyOf", [BigInt(id)]), col(cfg, "mintCtx", [BigInt(id)])]));
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i]!;
      const key = word(res[2 * i]!, 0);
      const mctx = word(res[2 * i + 1]!, 0);
      if (key === ZERO32) continue;
      if (mctx === ZERO32) {
        askPiece(id, key, 0, follow);
        await breathe();
        continue;
      }
      let st = mintCtxs.get(mctx);
      if (!st) {
        st = { fps: [session.key(mctx, 0)], open: true, waiting: [] };
        mintCtxs.set(mctx, st);
        askMint(mctx, st, follow);
        await breathe();
      }
      if (st.fps.includes(key)) found.push(id);
      else if (st.open) st.waiting.push({ id, key });
      if (aborted()) throw stop();
    }
    await flush(followBatch - 1);
  }
  await flush(0);
  o.onProgress?.(total, total);
  return [...new Set(found)].sort((a, b) => a - b);
}
