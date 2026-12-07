// SQLite persistence (node:sqlite, no native addon to build). Holds the raw decoded events, the seeds
// read from the contract and the recent block hashes used to detect reorgs. Everything the API serves
// is derived from these tables, so a restart replays them into memory instead of re-scanning the chain.

import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { Hex } from "./abi.ts";
import type { EventKind, IndexedEvent, MintKind } from "./model.ts";
import type { BlockHeader } from "./rpc.ts";

const SCHEMA_VERSION = "2";   // 2: Minted carries the mint kind

interface EventRow {
  block: number; log_index: number; tx_index: number; tx: string; at: number; kind: string;
  id: number | null; amount: string | null; addr: string | null; key1: string | null; key2: string | null; mint_kind: string | null;
}

export class Store {
  readonly db: DatabaseSync;
  private readonly q: Record<string, StatementSync>;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS blocks (number INTEGER PRIMARY KEY, hash TEXT NOT NULL, parent TEXT NOT NULL, ts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS events (
        block INTEGER NOT NULL, log_index INTEGER NOT NULL, tx_index INTEGER NOT NULL, tx TEXT NOT NULL, at INTEGER NOT NULL,
        kind TEXT NOT NULL, id INTEGER, amount TEXT, addr TEXT, key1 TEXT, key2 TEXT, mint_kind TEXT,
        PRIMARY KEY (block, log_index)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS seeds (id INTEGER PRIMARY KEY, seed TEXT NOT NULL, block INTEGER NOT NULL);
    `);
    this.q = {
      getMeta: this.db.prepare("SELECT v FROM meta WHERE k = ?"),
      setMeta: this.db.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v"),
      tip: this.db.prepare("SELECT number, hash, parent, ts FROM blocks ORDER BY number DESC LIMIT 1"),
      blocksDesc: this.db.prepare("SELECT number, hash, parent, ts FROM blocks ORDER BY number DESC"),
      putBlock: this.db.prepare("INSERT OR REPLACE INTO blocks (number, hash, parent, ts) VALUES (?, ?, ?, ?)"),
      putEvent: this.db.prepare(`INSERT OR REPLACE INTO events (block, log_index, tx_index, tx, at, kind, id, amount, addr, key1, key2, mint_kind)
                                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
      allEvents: this.db.prepare("SELECT * FROM events ORDER BY block, log_index"),
      putSeed: this.db.prepare("INSERT OR REPLACE INTO seeds (id, seed, block) VALUES (?, ?, ?)"),
      allSeeds: this.db.prepare("SELECT id, seed FROM seeds"),
      pruneBlocks: this.db.prepare("DELETE FROM blocks WHERE number < ?"),
      rbBlocks: this.db.prepare("DELETE FROM blocks WHERE number > ?"),
      rbEvents: this.db.prepare("DELETE FROM events WHERE block > ?"),
      rbSeeds: this.db.prepare("DELETE FROM seeds WHERE block > ?"),
    };
  }

  /**
   * The database belongs to one deployment. If the chain, contracts or start block change, the old
   * index is meaningless and is wiped rather than mixed with the new one.
   */
  ensureIdentity(identity: string): boolean {
    const current = this.meta("identity");
    if (current === `${SCHEMA_VERSION}|${identity}`) return false;
    this.tx(() => {
      this.db.exec("DELETE FROM blocks; DELETE FROM events; DELETE FROM seeds; DELETE FROM meta;");
      this.setMeta("identity", `${SCHEMA_VERSION}|${identity}`);
    });
    return current !== undefined;
  }

  meta(k: string): string | undefined {
    const row = this.q.getMeta!.get(k) as { v: string } | undefined;
    return row?.v;
  }
  setMeta(k: string, v: string): void { this.q.setMeta!.run(k, v); }

  tip(): BlockHeader | null {
    const r = this.q.tip!.get() as { number: number; hash: string; parent: string; ts: number } | undefined;
    return r ? { number: r.number, hash: r.hash as Hex, parentHash: r.parent as Hex, timestamp: r.ts } : null;
  }

  /** stored recent blocks, newest first */
  recentBlocks(): BlockHeader[] {
    return (this.q.blocksDesc!.all() as Array<{ number: number; hash: string; parent: string; ts: number }>)
      .map((r) => ({ number: r.number, hash: r.hash as Hex, parentHash: r.parent as Hex, timestamp: r.ts }));
  }

  /** commits one ingested range atomically: its events, its checkpoint headers, the new tip */
  commitRange(events: IndexedEvent[], headers: BlockHeader[], pruneBelow: number): void {
    this.tx(() => {
      for (const e of events) {
        this.q.putEvent!.run(e.block, e.logIndex, e.txIndex, e.tx, e.at, e.kind, e.id, e.amount === null ? null : e.amount.toString(),
          e.addr, e.key1, e.key2, e.mintKind);
      }
      for (const h of headers) this.q.putBlock!.run(h.number, h.hash, h.parentHash, h.timestamp);
      this.q.pruneBlocks!.run(pruneBelow);
    });
  }

  putSeeds(seeds: Array<{ id: number; seed: Hex; block: number }>): void {
    this.tx(() => { for (const s of seeds) this.q.putSeed!.run(s.id, s.seed, s.block); });
  }

  /** forgets everything above block `n` (a reorg) */
  rollback(n: number): void {
    this.tx(() => {
      this.q.rbBlocks!.run(n);
      this.q.rbEvents!.run(n);
      this.q.rbSeeds!.run(n);
    });
  }

  /** forgets everything (reorg deeper than the stored window) */
  reset(): void {
    this.db.exec("DELETE FROM blocks; DELETE FROM events; DELETE FROM seeds;");
  }

  events(): IndexedEvent[] {
    return (this.q.allEvents!.all() as unknown as EventRow[]).map((r) => ({
      block: r.block, logIndex: r.log_index, txIndex: r.tx_index, tx: r.tx as Hex, at: r.at, kind: r.kind as EventKind,
      id: r.id, amount: r.amount === null ? null : BigInt(r.amount), addr: r.addr as Hex | null,
      key1: r.key1 as Hex | null, key2: r.key2 as Hex | null, mintKind: r.mint_kind as MintKind | null,
    }));
  }

  seeds(): Array<{ id: number; seed: Hex }> {
    return this.q.allSeeds!.all() as Array<{ id: number; seed: Hex }>;
  }

  close(): void { this.db.close(); }

  private tx(fn: () => void): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      fn();
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
}
