// Chain reads. Everything in this package reads the chain through one injected function, a
// `BatchReader`: it executes a batch of eth_calls and returns each call's return data, or null when
// that call failed. The app builds one with `createMulticallReader` from any EIP-1193 `request`
// (a viem PublicClient's `request`, a wallet's provider, or a raw JSON-RPC fetch); tests may pass
// a fake.
//
// createMulticallReader ports the old page's read path: one eth_call to Multicall3 per batch, whose
// last sub-call reads the chain id back, so every answer proves it comes from the right network.
// Without Multicall3 on the chain it falls back to plain eth_calls after an eth_chainId check.

import { decodeFunctionResult, encodeFunctionData, type Abi } from "viem";
import { MULTICALL3_ADDRESS, multicall3Abi } from "./abi.ts";
import { CoreError } from "./errors.ts";
import { normalizeAddress, toBig, wordHex, type Address, type Hex, type IntLike } from "./hex.ts";

export interface ReadCall {
  to: Address;
  data: Hex;
}

/** Executes `calls` (at the same block when possible) and returns each return data, or null on failure. */
export type BatchReader = (calls: readonly ReadCall[]) => Promise<(Hex | null)[]>;

/** EIP-1193 request function (viem clients and injected wallets both have one). */
export type Eip1193Request = (args: { method: string; params?: readonly unknown[] }) => Promise<unknown>;

export interface MulticallReaderOptions {
  request: Eip1193Request;
  /** the collection's chain: any answer from another chain is refused with WRONG_CHAIN */
  chainId: IntLike;
  /** Multicall3 address, or null to never use it */
  multicall?: string | null;
  /** sub-calls per aggregate3 eth_call (the old page used CONFIG.MULTI) */
  batchSize?: number;
  /** concurrent plain eth_calls when Multicall3 is unavailable */
  concurrency?: number;
}

export interface MulticallReader extends BatchReader {
  /** "unknown" until the first read, then "on" (Multicall3 answered) or "off" (no code at its address) */
  readonly multicall: "unknown" | "on" | "off";
  /** forget what was learnt about the chain (call after the provider switched networks) */
  reset(): void;
}

const SEL_BALANCE = encodeFunctionData({ abi: multicall3Abi, functionName: "getEthBalance", args: [MULTICALL3_ADDRESS] }).slice(0, 10);
const SEL_BLOCK = encodeFunctionData({ abi: multicall3Abi, functionName: "getBlockNumber" });
const SEL_TIMESTAMP = encodeFunctionData({ abi: multicall3Abi, functionName: "getCurrentBlockTimestamp" });
const CHAIN_ID_DATA = encodeFunctionData({ abi: multicall3Abi, functionName: "getChainId" });

export function createMulticallReader(opts: MulticallReaderOptions): MulticallReader {
  const chainId = toBig(opts.chainId);
  const mc = opts.multicall === null ? null : normalizeAddress(opts.multicall ?? MULTICALL3_ADDRESS);
  const batchSize = opts.batchSize ?? 500;
  const concurrency = opts.concurrency ?? 4;
  let mode: "unknown" | "on" | "off" = mc ? "unknown" : "off";
  let chainChecked = false;
  const wrongChain = () => new CoreError("WRONG_CHAIN", "The RPC is not on the collection's network.");
  const failed = () => new CoreError("READ_FAILED", "A chain read failed. Try again.");

  async function ensureChain() {
    if (chainChecked) return;
    if (toBig(String(await opts.request({ method: "eth_chainId", params: [] }))) !== chainId) throw wrongChain();
    chainChecked = true;
  }

  /** one aggregate3 per chunk; null when Multicall3 turns out to be absent */
  async function aggregate(calls: readonly ReadCall[]): Promise<(Hex | null)[] | null> {
    const out: (Hex | null)[] = [];
    for (let i = 0; i < calls.length; i += batchSize) {
      const part = calls.slice(i, i + batchSize);
      const data = encodeFunctionData({
        abi: multicall3Abi,
        functionName: "aggregate3",
        args: [[...part.map((c) => ({ target: c.to, allowFailure: true, callData: c.data })), { target: mc!, allowFailure: true, callData: CHAIN_ID_DATA }]],
      });
      let decoded: readonly { success: boolean; returnData: Hex }[] | null = null;
      try {
        const raw = (await opts.request({ method: "eth_call", params: [{ to: mc, data }, "latest"] })) as Hex;
        if (typeof raw === "string" && raw !== "0x") {
          decoded = decodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", data: raw });
          if (decoded.length !== part.length + 1) decoded = null;
        }
      } catch {
        decoded = null;
      }
      if (!decoded) {
        // first read: is Multicall3 really absent from this chain? A transient error must not condemn it
        if (mode === "unknown" && i === 0) {
          let code: unknown = null;
          try {
            code = await opts.request({ method: "eth_getCode", params: [mc, "latest"] });
          } catch {
            code = null;
          }
          if (code === "0x") {
            mode = "off";
            return null;
          }
        }
        throw failed();
      }
      const id = decoded[decoded.length - 1]!;
      if (!id.success || id.returnData.length !== 66 || BigInt(id.returnData) !== chainId) throw wrongChain();
      mode = "on";
      chainChecked = true;
      for (const d of decoded.slice(0, -1)) out.push(d.success ? (d.returnData.toLowerCase() as Hex) : null);
    }
    return out;
  }

  /** plain eth_calls; Multicall3's own helpers become the equivalent JSON-RPC methods */
  async function plain(calls: readonly ReadCall[]): Promise<(Hex | null)[]> {
    await ensureChain();
    const out = new Array<Hex | null>(calls.length).fill(null);
    let next = 0;
    const one = async (c: ReadCall): Promise<Hex | null> => {
      if (mc && c.to === mc) {
        if (c.data.slice(0, 10) === SEL_BALANCE) {
          return wordHex(toBig(String(await opts.request({ method: "eth_getBalance", params: [`0x${c.data.slice(34, 74)}`, "latest"] }))));
        }
        if (c.data === SEL_BLOCK) return wordHex(toBig(String(await opts.request({ method: "eth_blockNumber", params: [] }))));
        if (c.data === SEL_TIMESTAMP) {
          const block = (await opts.request({ method: "eth_getBlockByNumber", params: ["latest", false] })) as { timestamp?: string } | null;
          return block?.timestamp ? wordHex(toBig(block.timestamp)) : null;
        }
      }
      const r = await opts.request({ method: "eth_call", params: [{ to: c.to, data: c.data }, "latest"] });
      return typeof r === "string" && /^0x([0-9a-fA-F]{2})*$/.test(r) ? (r.toLowerCase() as Hex) : null;
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, calls.length) }, async () => {
      while (next < calls.length) {
        const i = next++;
        try {
          out[i] = await one(calls[i]!);
        } catch {
          out[i] = null;
        }
      }
    }));
    return out;
  }

  const reader = (async (calls: readonly ReadCall[]) => {
    if (!calls.length) return [];
    if (mode !== "off") {
      const res = await aggregate(calls);
      if (res) return res;
    }
    return plain(calls);
  }) as MulticallReader;
  Object.defineProperty(reader, "multicall", { get: () => mode });
  reader.reset = () => {
    mode = mc ? "unknown" : "off";
    chainChecked = false;
  };
  return reader;
}

/** like the reader, but any missing read is an error: nothing is decided on a missing answer */
export async function readAll(reader: BatchReader, calls: readonly ReadCall[]): Promise<Hex[]> {
  const res = await reader(calls);
  if (res.length !== calls.length || res.some((r) => r === null || r === "0x")) throw new CoreError("READ_FAILED", "A chain read failed. Try again.");
  return res as Hex[];
}

// ───────────────────────── typed calls ─────────────────────────

/** an encoded view call */
export function viewCall(to: string, abi: Abi, functionName: string, args: readonly unknown[] = []): ReadCall {
  return { to: normalizeAddress(to), data: encodeFunctionData({ abi, functionName, args }) };
}

/** decodes the return data of a view call (single output unwrapped, several outputs as an array) */
export function decodeView<T = unknown>(abi: Abi, functionName: string, data: Hex): T {
  return decodeFunctionResult({ abi, functionName, data }) as T;
}

/** Multicall3 helper calls, answered without Multicall3 too (see `plain`) */
export const multicallCalls = {
  balance: (account: string, multicall: string = MULTICALL3_ADDRESS): ReadCall => viewCall(multicall, multicall3Abi as unknown as Abi, "getEthBalance", [normalizeAddress(account)]),
  blockNumber: (multicall: string = MULTICALL3_ADDRESS): ReadCall => viewCall(multicall, multicall3Abi as unknown as Abi, "getBlockNumber"),
  timestamp: (multicall: string = MULTICALL3_ADDRESS): ReadCall => viewCall(multicall, multicall3Abi as unknown as Abi, "getCurrentBlockTimestamp"),
};
