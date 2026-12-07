// createMulticallReader against fake EIP-1193 providers: chain id proof, Multicall3 absence fallback.

import { decodeFunctionData, encodeFunctionResult } from "viem";
import { describe, expect, it } from "vitest";
import { createMulticallReader, MULTICALL3_ADDRESS, multicall3Abi, multicallCalls, readAll, wordHex, type Hex } from "../src/index.ts";

const target = "0x1111111111111111111111111111111111111111";

/** a provider whose Multicall3 answers each sub-call with its own calldata length, and getChainId with `chainId` */
function provider(opts: { chainId: bigint; reportedChainId?: bigint; multicall: boolean }) {
  const calls: string[] = [];
  const request = async ({ method, params }: { method: string; params?: readonly unknown[] }): Promise<unknown> => {
    calls.push(method);
    if (method === "eth_chainId") return "0x" + (opts.reportedChainId ?? opts.chainId).toString(16);
    if (method === "eth_getCode") return opts.multicall ? "0x60" : "0x";
    if (method === "eth_blockNumber") return "0x10";
    if (method === "eth_call") {
      const { to, data } = params![0] as { to: string; data: Hex };
      if (to === MULTICALL3_ADDRESS) {
        if (!opts.multicall) return "0x";
        const { args } = decodeFunctionData({ abi: multicall3Abi, data });
        const subs = args![0] as readonly { target: string; callData: Hex }[];
        const results = subs.map((s) => s.target.toLowerCase() === MULTICALL3_ADDRESS
          ? { success: true, returnData: wordHex(opts.reportedChainId ?? opts.chainId) }
          : s.callData === "0xdead" ? { success: false, returnData: "0x" as Hex } : { success: true, returnData: wordHex(BigInt((s.callData.length - 2) / 2)) });
        return encodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", result: results });
      }
      if (data === "0xdead") throw new Error("execution reverted");
      return wordHex(BigInt((data.length - 2) / 2));
    }
    throw new Error("unexpected " + method);
  };
  return { request, calls };
}

describe("createMulticallReader", () => {
  it("batches through Multicall3 and checks the chain id in every batch", async () => {
    const p = provider({ chainId: 5n, multicall: true });
    const reader = createMulticallReader({ request: p.request, chainId: 5n, batchSize: 2 });
    const res = await reader([{ to: target, data: "0x01" }, { to: target, data: "0xdead" }, { to: target, data: "0x010203" }]);
    expect(res).toEqual([wordHex(1n), null, wordHex(3n)]);
    expect(reader.multicall).toBe("on");
    expect(p.calls).toEqual(["eth_call", "eth_call"]);
    await expect(readAll(reader, [{ to: target, data: "0xdead" }])).rejects.toMatchObject({ code: "READ_FAILED" });
  });
  it("refuses another chain", async () => {
    const p = provider({ chainId: 5n, reportedChainId: 6n, multicall: true });
    await expect(createMulticallReader({ request: p.request, chainId: 5n })([{ to: target, data: "0x01" }])).rejects.toMatchObject({ code: "WRONG_CHAIN" });
    const q = provider({ chainId: 5n, reportedChainId: 6n, multicall: false });
    await expect(createMulticallReader({ request: q.request, chainId: 5n })([{ to: target, data: "0x01" }])).rejects.toMatchObject({ code: "WRONG_CHAIN" });
  });
  it("falls back to plain calls when Multicall3 has no code, Multicall3 helpers included", async () => {
    const p = provider({ chainId: 5n, multicall: false });
    const reader = createMulticallReader({ request: p.request, chainId: 5n });
    const res = await reader([{ to: target, data: "0x0102" }, { to: target, data: "0xdead" }, multicallCalls.blockNumber()]);
    expect(res).toEqual([wordHex(2n), null, wordHex(16n)]);
    expect(reader.multicall).toBe("off");
    expect(p.calls.slice(0, 3)).toEqual(["eth_call", "eth_getCode", "eth_chainId"]);
  });
});
