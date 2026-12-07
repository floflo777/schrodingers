// The cheapest CryptoPunk the vault could buy: offered for sale to anyone, on the CryptoPunks contract,
// by its current owner.
//
// Reading the 10,000 offers costs 26 Multicall3 calls, so it is done once at startup and then every
// FULL_SCAN_MS as a safety net. In between, one small eth_getLogs every FLOOR_MS lists what happened
// on the CryptoPunks contract since the last look, and only the punks those logs name are read again
// (one call, usually none: the contract sees a handful of events a day). Logs are read without knowing
// their signatures: every CryptoPunks event names its punk in topics[1] or in its first data word, and
// reading a punk that did not change costs nothing.
//
// It is display data only: it lives outside the index and the snapshots, a failed step keeps the last
// answer, and nothing here can stop or delay the indexer.

import { addressAt, callUint, decodeAggregate3, encodeAggregate3, uintAt, type Call, type Hex } from "./abi.ts";
import type { PunkFloor } from "../../../shared/api.ts";
import type { RawLog, Rpc } from "./rpc.ts";
import { CACHE, renderDocSync, type Doc } from "./server.ts";

const SEL_OFFERED = "0x088f11f3";       // punksOfferedForSale(uint256)
const SEL_OWNER = "0x58178168";         // punkIndexToAddress(uint256)
const PUNKS = 10000;
const CHUNK = 400;                      // punks per Multicall3 call
const CANDIDATES = 8;                   // cheapest offers whose seller is checked against the current owner
const FULL_SCAN_MS = 6 * 3600 * 1000;
const OVERLAP = 6;                      // blocks read again at each step, so a shallow reorg is seen
const MAX_LOG_SPAN = 45;                // some public nodes refuse eth_getLogs over more than 50 blocks
const LAG = 2;                          // blocks behind the head: a fallback node a block late still answers eth_getLogs

export interface Offer { punk: number; price: bigint; seller: Hex }

/** one answer of punksOfferedForSale: (bool isForSale, uint256 punkIndex, address seller, uint256 minValue, address onlySellTo) */
export function decodeOffer(punk: number, data: Hex): Offer | null {
  if (data.length < 2 + 64 * 5) throw new Error(`punk ${punk}: short answer`);
  if (uintAt(data, 0) !== 1n) return null;      // not for sale
  if (uintAt(data, 4) !== 0n) return null;      // offered to one buyer only: the vault cannot buy it
  return { punk, price: uintAt(data, 3), seller: addressAt(data, 2) };
}

/** cheapest first, lowest punk number on a tie */
export function cheapest(offers: Iterable<Offer>, n: number): Offer[] {
  return [...offers].sort((a, b) => (a.price < b.price ? -1 : a.price > b.price ? 1 : a.punk - b.punk)).slice(0, n);
}

/** the punks a batch of CryptoPunks logs may have changed */
export function punksNamed(logs: Pick<RawLog, "topics" | "data">[]): number[] {
  const out = new Set<number>();
  for (const l of logs) {
    for (const word of [l.topics[1], l.data.length >= 66 ? `0x${l.data.slice(2, 66)}` : undefined]) {
      if (word !== undefined && BigInt(word) < BigInt(PUNKS)) out.add(Number(BigInt(word)));
    }
  }
  return [...out].sort((a, b) => a - b);
}

export interface FloorConfig { punks: string; multicall: string; vault: string; floorMs: number }

export class FloorWatcher {
  private readonly rpc: Rpc;
  private readonly cfg: FloorConfig;
  private readonly log: (m: string) => void;
  private offers = new Map<number, Offer>();    // every punk on public sale
  private next: number | null = null;           // first block the offers do not reflect yet
  private lastFull = 0;
  private floor: Pick<PunkFloor, "punk" | "price"> = { punk: null, price: null };
  private timer: NodeJS.Timeout | null = null;
  private wake: (() => void) | null = null;
  private running = false;
  /** what GET /api/punk-floor.json answers; all null until the first scan succeeds */
  doc: Doc = renderDocSync({ punk: null, price: null, block: null, updatedAt: null } satisfies PunkFloor, CACHE.floor);

  constructor(rpc: Rpc, cfg: FloorConfig, log: (m: string) => void) {
    this.rpc = rpc;
    this.cfg = cfg;
    this.log = log;
  }

  start(): void {
    this.running = true;
    void this.loop();
  }

  stop(): void {
    this.running = false;
    this.refresh();
  }

  /** look again now instead of at the end of the wait (the vault just bought a punk: the target changed) */
  refresh(): void {
    if (this.timer) clearTimeout(this.timer);
    this.wake?.();
  }

  private async loop(): Promise<void> {
    while (this.running) {
      try {
        this.doc = renderDocSync(await this.step(), CACHE.floor);
      } catch (e) {
        this.log(`punk floor not refreshed, last answer kept: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (!this.running) return;
      await new Promise<void>((resolve) => { this.wake = resolve; this.timer = setTimeout(resolve, this.cfg.floorMs); });
      this.wake = null;
    }
  }

  private async aggregate(calls: Call[]): Promise<Hex[]> {
    const res = decodeAggregate3(await this.rpc.ethCall(this.cfg.multicall, encodeAggregate3(calls), "latest"));
    if (res.length !== calls.length) throw new Error("multicall answered the wrong number of calls");
    return res.map((r, i) => {
      // a skipped punk could hide the cheapest offer: the whole step is void instead
      if (!r.success) throw new Error(`call ${i} of a batch failed`);
      return r.data;
    });
  }

  /** the current public offer of each punk in `ids`, null when it has none */
  private async readOffers(ids: number[]): Promise<Array<[number, Offer | null]>> {
    const out: Array<[number, Offer | null]> = [];
    for (let from = 0; from < ids.length; from += CHUNK) {
      const part = ids.slice(from, from + CHUNK);
      const answers = await this.aggregate(part.map((i) => ({ target: this.cfg.punks, data: callUint(SEL_OFFERED, i) })));
      answers.forEach((data, k) => out.push([part[k]!, decodeOffer(part[k]!, data)]));
    }
    return out;
  }

  /** one look at the chain: a full scan when due, otherwise the logs since the last look */
  async step(): Promise<PunkFloor> {
    const head = (await this.rpc.blockNumber()) - LAG;
    const from = this.next === null ? null : Math.max(0, this.next - OVERLAP);
    let changed = true;
    if (from === null || head - from + 1 > MAX_LOG_SPAN || Date.now() - this.lastFull >= FULL_SCAN_MS) {
      const all = await this.readOffers(Array.from({ length: PUNKS }, (_, i) => i));
      this.offers = new Map(all.flatMap(([i, o]) => (o ? [[i, o] as const] : [])));
      this.lastFull = Date.now();
    } else {
      const named = from > head ? [] : punksNamed(await this.rpc.logs([this.cfg.punks], from, head));
      // read first, apply after: a failed read leaves the offers and `next` as they were
      for (const [i, o] of await this.readOffers(named)) { if (o) this.offers.set(i, o); else this.offers.delete(i); }
      changed = named.length > 0;
    }
    if (changed) this.floor = await this.pick();
    this.next = head + 1;
    return { ...this.floor, block: head, updatedAt: Math.floor(Date.now() / 1000) };
  }

  /** buyPunk refuses an offer whose seller no longer owns the punk, so the owner is checked */
  private async pick(): Promise<Pick<PunkFloor, "punk" | "price">> {
    const top = cheapest(this.offers.values(), CANDIDATES);
    const owners = top.length ? await this.aggregate(top.map((o) => ({ target: this.cfg.punks, data: callUint(SEL_OWNER, o.punk) }))) : [];
    const best = top.find((o, i) => addressAt(owners[i]!, 0) === o.seller && o.seller !== this.cfg.vault);
    return best ? { punk: best.punk, price: best.price.toString() } : { punk: null, price: null };
  }
}
