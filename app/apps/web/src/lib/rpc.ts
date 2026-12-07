"use client";
import { createPublicClient, http, parseAbi, type PublicClient } from "viem";
import { mainnet } from "viem/chains";
import { CONFIG } from "@/config";

// Read-only RPC for live per-user reads (through the rpc filter in production). Collection-wide data
// never comes from here: it comes from the indexer (src/data). JSON-RPC batching is on; the filter
// accepts batches and micro-caches identical reads.

let client: PublicClient | null = null;

export function publicClient(): PublicClient {
  if (!client) {
    const url = new URL(CONFIG.RPC_URL, window.location.href).toString();
    client = createPublicClient({
      chain: { ...mainnet, id: CONFIG.CHAIN_ID },
      transport: http(url, { batch: { batchSize: 20, wait: 16 }, retryCount: 1, timeout: 15_000 }),
    }) as PublicClient;
  }
  return client;
}

export const punksDataAbi = parseAbi(["function punkImageSvg(uint16 index) view returns (string)"]);
export const punksAbi = parseAbi([
  "function punksOfferedForSale(uint256) view returns (bool isForSale, uint256 punkIndex, address seller, uint256 minValue, address onlySellTo)",
  "function punkIndexToAddress(uint256) view returns (address)",
]);
