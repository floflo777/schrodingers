// The single writer: follows the chain, stores events, keeps the in-memory model and publishes a new
// snapshot after every processed tick.
//
// Following the chain
//   - Backfill from DEPLOY_BLOCK in ranges of LOG_RANGE blocks, then poll the head every POLL_MS.
//   - Each committed range stores the header of its last block (and of every block holding a log),
//     so the last REORG_DEPTH blocks stay re-checkable.
//   - Reorg detection: before each tick the stored tip hash is compared with the node's block at that
//     height, and every new range must link to the stored tip through parentHash. On mismatch the
//     newest stored block that still matches the chain is found, everything above it is deleted and
//     the model is rebuilt from SQLite. A reorg deeper than the stored window triggers a full resync.
//   - Inside the reorg window every log is checked against the block hash of a header fetched after
//     eth_getLogs, so a reorg in the middle of a range retries the range instead of mixing branches.
//
// Mint kind
//   Minted carries it (uint8 kind: 0 public, 1 BMAP, 2 founder).

import {
  SEL, TOPIC, addressAt, bytes32At, call0, callAddress, callUint, decodeAggregate3, encodeAggregate3, smallUint, uintAt,
  type Call, type Hex,
} from "./abi.ts";
import type { Config } from "./config.ts";
import type { Store } from "./db.ts";
import { Model, type EventKind, type IndexedEvent, type MintKind } from "./model.ts";
import { Rpc, RpcError, type BlockHeader, type RawLog } from "./rpc.ts";
import { Snapshot, type ChainState } from "./snapshot.ts";

const MULTICALL_CHUNK = 400;

/** immutable contract parameters, read once */
interface Constants {
  maxSupply: number;
  maxPrice: bigint;
  pacePrice: bigint;
  targetDuration: number;
  doubling: number;
  mintWindow: number;
  bidLock: number;
  bmapReserve: number;
  founderReserve: number;
  publicSupply: number;
  mintStart: number;
}

class ReorgDetected extends Error {}
class RangeChanged extends Error {}

export interface IndexerEvents {
  onPublish?: (s: Snapshot) => Promise<void> | void;
  log?: (msg: string) => void;
}

export class Indexer {
  private readonly cfg: Config;
  private readonly rpc: Rpc;
  private readonly store: Store;
  private readonly hooks: IndexerEvents;
  private consts: Constants | null = null;
  private model = new Model();
  private pendingSeeds = new Map<number, number>();   // id -> mint block, seed not read yet
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private wake: (() => void) | null = null;
  private publishedHash: string | null = null;   // tip of the last snapshot, to skip idle polls
  private seedsChanged = false;
  private logRange: number;                      // current eth_getLogs span, halved when the node refuses

  /** status for /healthz */
  head: number | null = null;
  synced = false;
  lastError: string | null = null;
  snapshot: Snapshot | null = null;

  constructor(cfg: Config, store: Store, hooks: IndexerEvents = {}) {
    this.cfg = cfg;
    this.rpc = new Rpc(cfg.rpcUrl, cfg.rpcTimeoutMs);
    this.store = store;
    this.hooks = hooks;
    this.logRange = cfg.logRange;
  }

  private log(msg: string): void {
    (this.hooks.log ?? ((m: string) => console.log(m)))(msg);
  }

  // ───────── lifecycle ─────────

  async init(): Promise<void> {
    const chainId = await this.rpc.chainId();
    if (chainId !== this.cfg.chainId) throw new Error(`node is on chain ${chainId}, CHAIN_ID is ${this.cfg.chainId}`);
    const wiped = this.store.ensureIdentity(`${chainId}|${this.cfg.collection}|${this.cfg.vault}|${this.cfg.deployBlock}`);
    if (wiped) this.log("configuration changed: previous index discarded");
    this.consts = await this.readConstants();
    this.reload();
  }

  /** runs ticks until stop(); errors are logged and retried after POLL_MS */
  async run(): Promise<void> {
    this.running = true;
    while (this.running) {
      // sleep POLL_MS once caught up or after a failure; keep going at once during a backfill
      let sleep = true;
      try {
        sleep = await this.tick();
        this.lastError = null;
      } catch (e) {
        this.lastError = e instanceof Error ? e.message : String(e);
        this.log(`tick failed: ${this.lastError}`);
        this.reload();   // the model may have advanced past what was committed
      }
      if (!this.running) break;
      if (!sleep) continue;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        this.timer = setTimeout(resolve, this.cfg.pollMs);
      });
      this.wake = null;
    }
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.wake?.();
  }

  /** rebuilds the model from SQLite (startup, after a reorg or a failed tick) */
  private reload(): void {
    this.model = new Model();
    this.model.apply(this.store.events());
    for (const s of this.store.seeds()) this.model.setSeed(s.id, s.seed);
    this.pendingSeeds = new Map();
    for (const cat of this.model.cats) if (cat && !cat.seed) this.pendingSeeds.set(cat.id, cat.mintBlock);
  }

  // ───────── one tick ─────────

  /**
   * Processes up to the head (or a bounded slice of the backfill) and publishes a snapshot.
   * Returns true when the index has caught up with the head.
   */
  async tick(): Promise<boolean> {
    const head = await this.rpc.blockNumber();
    this.head = head;
    const target = head - this.cfg.confirmations;

    let tip = this.store.tip();
    if (tip) {
      const h = await this.rpc.header(tip.number);
      if (!h || h.hash !== tip.hash) {
        await this.handleReorg();
        tip = this.store.tip();
      }
    }

    let from = tip ? tip.number + 1 : this.cfg.deployBlock;
    // a tick handles at most 20 ranges, so a long backfill keeps checking the head and reorgs
    let ranges = 0;
    while (from <= target && ranges < 20) {
      const to = Math.min(from + this.logRange - 1, target);
      try {
        await this.ingest(from, to, head);
      } catch (e) {
        if (e instanceof ReorgDetected) {
          await this.handleReorg();
          return false;
        }
        if (e instanceof RangeChanged) return false;   // the chain moved under us: retry at once
        // providers cap eth_getLogs (block span or result count): halve the span and retry
        if (e instanceof RpcError && e.code !== undefined && to > from) {
          this.logRange = Math.max(1, Math.floor((to - from + 1) / 2));
          this.log(`eth_getLogs refused (${e.message}), range now ${this.logRange} blocks`);
          continue;
        }
        throw e;
      }
      from = to + 1;
      ranges++;
      // grow back slowly after a refusal, up to LOG_RANGE
      if (this.logRange < this.cfg.logRange) this.logRange = Math.min(this.cfg.logRange, this.logRange + Math.ceil(this.logRange / 4));
    }
    await this.readPendingSeeds();
    const caughtUp = from > target;
    const tipNow = this.store.tip();
    // documents are only published once caught up: a half-backfilled index would show a wrong market
    if (caughtUp && tipNow && (tipNow.hash !== this.publishedHash || this.seedsChanged)) {
      this.synced = true;
      await this.publish(tipNow);
      this.publishedHash = tipNow.hash;
      this.seedsChanged = false;
    }
    return caughtUp;
  }

  /** ingests [from, to]; throws ReorgDetected if it does not link to the stored tip */
  private async ingest(from: number, to: number, head: number): Promise<void> {
    const tip = this.store.tip();
    const unsafe = to > head - this.cfg.reorgDepth;   // inside the window where reorgs happen

    const headers = new Map<number, BlockHeader>();
    const header = async (n: number): Promise<BlockHeader> => {
      let h = headers.get(n);
      if (!h) {
        const got = await this.rpc.header(n);
        if (!got) throw new RangeChanged(`block ${n} not available`);
        headers.set(n, got);
        h = got;
      }
      return h;
    };

    const toHeader = await header(to);
    if (tip && unsafe && tip.number === from - 1) {
      const first = await header(from);
      if (first.parentHash !== tip.hash) throw new ReorgDetected();
    }
    const logs = (await this.rpc.logs([this.cfg.collection, this.cfg.vault], from, to)).filter((l) => !l.removed);
    if (unsafe) {
      // the range must still be the same chain after the logs were read
      const again = await this.rpc.header(to);
      if (!again || again.hash !== toHeader.hash) throw new RangeChanged();
    }

    // block timestamps (and, in the reorg window, block hash checks) for blocks holding logs
    const stamped: Array<{ log: RawLog; at: number }> = [];
    for (const log of logs) {
      let at: number;
      if (log.blockTimestamp !== undefined && !unsafe) at = log.blockTimestamp;
      else {
        const h = await header(log.blockNumber);
        if (h.hash !== log.blockHash) throw new RangeChanged();
        at = h.timestamp;
      }
      stamped.push({ log, at });
    }
    stamped.sort((a, b) => a.log.blockNumber - b.log.blockNumber || a.log.logIndex - b.log.logIndex);

    const events: IndexedEvent[] = [];
    for (const { log, at } of stamped) {
      const e = decodeLog(log, at, this.cfg.collection, this.cfg.vault);
      if (e) events.push(e);
    }

    // checkpoints: the range end, plus every header fetched inside the reorg window
    const keep = [...headers.values()].filter((h) => h.number === to || h.number > head - this.cfg.reorgDepth);
    this.store.commitRange(events, keep, to - this.cfg.reorgDepth);
    this.model.apply(events);
    for (const e of events) if (e.kind === "Minted") this.pendingSeeds.set(e.id!, e.block);
    if (events.length) this.log(`blocks ${from}..${to}: ${events.length} events`);
  }

  private async handleReorg(): Promise<void> {
    for (const b of this.store.recentBlocks()) {
      const h = await this.rpc.header(b.number);
      if (h && h.hash === b.hash) {
        this.log(`reorg: rolling back to block ${b.number}`);
        this.store.rollback(b.number);
        this.reload();
        this.publishedHash = null;
        return;
      }
    }
    this.log("reorg deeper than the stored window: full resync from DEPLOY_BLOCK");
    this.store.reset();
    this.synced = false;
    this.reload();
    this.publishedHash = null;
  }

  // ───────── contract reads ─────────

  private async multicall(calls: Call[], block: number | "latest"): Promise<Array<Hex | null>> {
    const out: Array<Hex | null> = [];
    for (let i = 0; i < calls.length; i += MULTICALL_CHUNK) {
      const chunk = calls.slice(i, i + MULTICALL_CHUNK);
      const ret = await this.rpc.ethCall(this.cfg.multicall, encodeAggregate3(chunk), block);
      if (ret === "0x") throw new Error(`no Multicall3 at ${this.cfg.multicall} (set MULTICALL)`);
      for (const r of decodeAggregate3(ret)) out.push(r.success && r.data.length >= 66 ? r.data : null);
    }
    return out;
  }

  private async readConstants(): Promise<Constants> {
    const C = this.cfg.collection;
    const names = ["MAX_SUPPLY", "MAX_PRICE", "PACE_PRICE", "TARGET_DURATION", "DOUBLING", "MINT_WINDOW", "BID_LOCK",
      "bmapReserve", "founderReserve", "publicSupply", "mintStart"] as const;
    const r = await this.multicall(names.map((n) => ({ target: C, data: call0(SEL[n]) })), "latest");
    if (r.some((x) => x === null)) throw new Error(`COLLECTION ${C} does not answer the Collection ABI (wrong address or not deployed yet)`);
    const v = Object.fromEntries(names.map((n, i) => [n, uintAt(r[i]!, 0)])) as Record<(typeof names)[number], bigint>;
    return {
      maxSupply: smallUint(v.MAX_SUPPLY, "MAX_SUPPLY"),
      maxPrice: v.MAX_PRICE,
      pacePrice: v.PACE_PRICE,
      targetDuration: smallUint(v.TARGET_DURATION, "TARGET_DURATION"),
      doubling: smallUint(v.DOUBLING, "DOUBLING"),
      mintWindow: smallUint(v.MINT_WINDOW, "MINT_WINDOW"),
      bidLock: smallUint(v.BID_LOCK, "BID_LOCK"),
      bmapReserve: smallUint(v.bmapReserve, "bmapReserve"),
      founderReserve: smallUint(v.founderReserve, "founderReserve"),
      publicSupply: smallUint(v.publicSupply, "publicSupply"),
      mintStart: smallUint(v.mintStart, "mintStart"),
    };
  }

  /** seedOf(id) for every minted cat whose seed is not stored yet */
  private async readPendingSeeds(): Promise<void> {
    if (this.pendingSeeds.size === 0) return;
    const ids = [...this.pendingSeeds.keys()];
    const r = await this.multicall(ids.map((id) => ({ target: this.cfg.collection, data: callUint(SEL.seedOf, id) })), "latest");
    const found: Array<{ id: number; seed: Hex; block: number }> = [];
    ids.forEach((id, i) => {
      const seed = r[i] ? bytes32At(r[i]!, 0) : null;
      // a zero seed means the mint is not on the node's latest chain (reorg in flight): retry later
      if (seed && BigInt(seed) !== 0n) found.push({ id, seed, block: this.pendingSeeds.get(id)! });
    });
    this.store.putSeeds(found);
    if (found.length) this.seedsChanged = true;
    for (const s of found) {
      this.model.setSeed(s.id, s.seed);
      this.pendingSeeds.delete(s.id);
    }
  }

  /** contract state at block `n` for the stats document */
  private async readState(n: number): Promise<ChainState> {
    const C = this.cfg.collection, c = this.consts!;
    const calls: Call[] = [
      { target: C, data: call0(SEL.totalSupply) },
      { target: C, data: call0(SEL.publicMinted) },
      { target: C, data: call0(SEL.bmapMinted) },
      { target: C, data: call0(SEL.founderMinted) },
      { target: C, data: call0(SEL.mintOpen) },
      { target: C, data: call0(SEL.renderer) },
      { target: this.cfg.vault, data: call0(SEL.spendable) },
      { target: this.cfg.multicall, data: callAddress(SEL.getEthBalance, this.cfg.vault) },
    ];
    let r: Array<Hex | null>;
    try {
      r = await this.multicall(calls, n);
    } catch {
      r = await this.multicall(calls, "latest");   // node without state for that block (rare, pruned)
    }
    const u = (i: number): bigint => (r[i] ? uintAt(r[i]!, 0) : 0n);
    return {
      maxSupply: c.maxSupply, bmapReserve: c.bmapReserve, founderReserve: c.founderReserve, publicSupply: c.publicSupply,
      mintStart: c.mintStart, bidLock: c.bidLock, maxPrice: c.maxPrice, pacePrice: c.pacePrice,
      targetDuration: c.targetDuration, doubling: c.doubling, mintWindow: c.mintWindow,
      totalSupply: Number(u(0)), publicMinted: Number(u(1)), bmapMinted: Number(u(2)), founderMinted: Number(u(3)),
      mintOpen: u(4) === 1n, renderer: r[5] ? addressAt(r[5]!, 0) : "0x0000000000000000000000000000000000000000",
      vaultSpendable: u(6), vaultBalance: u(7),
    };
  }

  private async publish(tip: BlockHeader): Promise<void> {
    const state = await this.readState(tip.number);
    this.snapshot = new Snapshot(this.model, state, tip.number, tip.timestamp);
    await this.hooks.onPublish?.(this.snapshot);
  }
}

// ───────── log decoding ─────────

/** Minted.kind: 0 public, 1 BMAP, 2 founder */
const MINT_KINDS: readonly MintKind[] = ["public", "bmap", "founder"];

const KIND_BY_TOPIC = new Map<string, EventKind>(Object.entries(TOPIC).map(([k, v]) => [v, k as EventKind]));

/** decodes a raw log of the collection or the vault, null for anything else (e.g. vault Deposit) */
export function decodeLog(log: RawLog, at: number, collection: string, vault: string): IndexedEvent | null {
  const kind = KIND_BY_TOPIC.get(log.topics[0] ?? "");
  if (!kind) return null;
  const fromVault = log.address === vault;
  if (fromVault !== (kind === "PunkBought") || (!fromVault && log.address !== collection)) return null;
  const e: IndexedEvent = {
    block: log.blockNumber, logIndex: log.logIndex, txIndex: log.transactionIndex, tx: log.transactionHash, at, kind,
    id: null, amount: null, addr: null, key1: null, key2: null, mintKind: null,
  };
  const d = log.data;
  const topicId = (): number => smallUint(BigInt(log.topics[1]!), "id");
  switch (kind) {
    case "Minted": {
      e.id = topicId(); e.key1 = bytes32At(d, 0); e.amount = uintAt(d, 1); e.key2 = log.topics[2]!;
      const kind = MINT_KINDS[Number(uintAt(d, 2))];
      if (!kind) throw new Error(`Minted ${e.id}: unknown kind ${uintAt(d, 2)}`);
      e.mintKind = kind;
      break;
    }
    case "Moved": e.id = topicId(); e.key1 = bytes32At(d, 0); e.key2 = bytes32At(d, 1); break;
    case "Listed": e.id = topicId(); e.amount = uintAt(d, 0); e.addr = addressAt(d, 1); break;
    case "Sold": e.id = topicId(); e.amount = uintAt(d, 0); e.key1 = bytes32At(d, 1); break;
    case "BidPlaced": e.id = topicId(); e.addr = `0x${log.topics[2]!.slice(26)}`; e.amount = uintAt(d, 0); e.key1 = bytes32At(d, 1); break;
    case "BidWithdrawn": e.id = topicId(); e.addr = `0x${log.topics[2]!.slice(26)}`; e.amount = uintAt(d, 0); break;
    case "RendererSet": e.addr = addressAt(d, 0); break;
    case "PunkBought": e.id = topicId(); e.amount = uintAt(d, 0); e.addr = `0x${log.topics[2]!.slice(26)}`; break;
  }
  return e;
}
