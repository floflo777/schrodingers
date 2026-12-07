// Minimal JSON-RPC client over fetch. Only the handful of read methods the indexer needs.
// No dependency: the node behind RPC_URL is trusted, responses are still shape-checked where it matters.

import type { Hex } from "./abi.ts";

export interface BlockHeader {
  number: number;
  hash: Hex;
  parentHash: Hex;
  timestamp: number;
}

export interface RawLog {
  address: Hex;
  topics: Hex[];
  data: Hex;
  blockNumber: number;
  blockHash: Hex;
  transactionHash: Hex;
  transactionIndex: number;
  logIndex: number;
  removed?: boolean;
  blockTimestamp?: number;   // returned by recent nodes (reth, geth, anvil), saves a header fetch
}

export interface RawTx {
  hash: Hex;
  from: Hex;
  to: Hex | null;
  input: Hex;
}

export class RpcError extends Error {
  code: number | undefined;
  constructor(message: string, code?: number) {
    super(message);
    this.code = code;
  }
}

const hexNum = (h: string): number => {
  const n = Number(BigInt(h));
  if (!Number.isSafeInteger(n)) throw new RpcError(`number out of range: ${h}`);
  return n;
};
export const toQuantity = (n: number | bigint): Hex => `0x${n.toString(16)}`;

export class Rpc {
  // RPC_URL may list several nodes separated by commas: the first is preferred, the others are
  // fallbacks. A node that fails (transport, HTTP error, anti-bot page, rate limit) is left for the next.
  private readonly urls: string[];
  private current = 0;
  private readonly timeoutMs: number;
  private nextId = 1;

  constructor(url: string, timeoutMs = 15000) {
    this.urls = url.split(",").map((u) => u.trim()).filter(Boolean);
    if (!this.urls.length) throw new RpcError("RPC_URL is empty");
    this.timeoutMs = timeoutMs;
  }

  /** One JSON-RPC call. Transport errors are retried a few times with backoff, RPC errors are not. */
  async call<T>(method: string, params: unknown[]): Promise<T> {
    let lastError: unknown;
    const tries = Math.max(4, this.urls.length * 2);
    for (let attempt = 0; attempt < tries; attempt++) {
      if (attempt > 0) {
        this.current = (this.current + 1) % this.urls.length; // next node
        if (this.urls.length === 1 || attempt >= this.urls.length) await new Promise((r) => setTimeout(r, 200 * 2 ** Math.min(attempt, 4)));
      }
      let body: { result?: T; error?: { code: number; message: string } };
      try {
        const res = await fetch(this.urls[this.current]!, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (!res.ok) {
          lastError = new RpcError(`HTTP ${res.status} from node`);
          await res.body?.cancel();
          continue;
        }
        body = (await res.json()) as typeof body; // an anti-bot HTML page fails here and moves to the next node
      } catch (e) {
        lastError = e;
        continue;
      }
      if (body === null || typeof body !== "object") { lastError = new RpcError("unexpected response"); continue; }
      if (body.error) {
        const e = new RpcError(`${method}: ${body.error.message}`, body.error.code);
        // provider-side refusals are worth another node; real RPC errors (bad range, etc.) are not
        if (body.error.code === 429 || body.error.code === -32005 || /rate|capacity|discontinued|no longer available|unauthori|denied/i.test(String(body.error.message))) { lastError = e; continue; }
        throw e;
      }
      return body.result as T;
    }
    throw lastError instanceof Error ? lastError : new RpcError(String(lastError));
  }

  async chainId(): Promise<number> {
    return hexNum(await this.call<string>("eth_chainId", []));
  }

  async blockNumber(): Promise<number> {
    return hexNum(await this.call<string>("eth_blockNumber", []));
  }

  async header(n: number): Promise<BlockHeader | null> {
    const b = await this.call<{ number: string; hash: Hex; parentHash: Hex; timestamp: string } | null>(
      "eth_getBlockByNumber", [toQuantity(n), false]);
    if (!b) return null;
    return { number: hexNum(b.number), hash: b.hash.toLowerCase() as Hex, parentHash: b.parentHash.toLowerCase() as Hex, timestamp: hexNum(b.timestamp) };
  }

  async logs(addresses: string[], fromBlock: number, toBlock: number): Promise<RawLog[]> {
    type L = Omit<RawLog, "blockNumber" | "transactionIndex" | "logIndex" | "blockTimestamp"> & {
      blockNumber: string; transactionIndex: string; logIndex: string; blockTimestamp?: string;
    };
    const raw = await this.call<L[]>("eth_getLogs", [{ address: addresses, fromBlock: toQuantity(fromBlock), toBlock: toQuantity(toBlock) }]);
    return raw.map((l) => ({
      address: l.address.toLowerCase() as Hex,
      topics: l.topics.map((t) => t.toLowerCase() as Hex),
      data: l.data.toLowerCase() as Hex,
      blockNumber: hexNum(l.blockNumber),
      blockHash: l.blockHash.toLowerCase() as Hex,
      transactionHash: l.transactionHash.toLowerCase() as Hex,
      transactionIndex: hexNum(l.transactionIndex),
      logIndex: hexNum(l.logIndex),
      removed: l.removed,
      blockTimestamp: l.blockTimestamp ? hexNum(l.blockTimestamp) : undefined,
    }));
  }

  async transaction(hash: Hex): Promise<RawTx | null> {
    const t = await this.call<RawTx | null>("eth_getTransactionByHash", [hash]);
    if (!t) return null;
    return { hash: t.hash, from: t.from.toLowerCase() as Hex, to: t.to ? (t.to.toLowerCase() as Hex) : null, input: t.input.toLowerCase() as Hex };
  }

  async ethCall(to: string, data: Hex, block: number | "latest"): Promise<Hex> {
    return this.call<Hex>("eth_call", [{ to, data }, block === "latest" ? "latest" : toQuantity(block)]);
  }
}
