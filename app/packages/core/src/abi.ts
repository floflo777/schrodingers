// ABIs. The collection and vault ABIs are the generated files in app/shared (from forge `out/`),
// imported as JSON; the few external contracts the app reads are declared here.

import type { Abi } from "viem";
import collectionJson from "../../../shared/collection.abi.json";
import vaultJson from "../../../shared/vault.abi.json";

export const collectionAbi = collectionJson as Abi;
export const vaultAbi = vaultJson as Abi;

/** Multicall3, deployed at the same address on every major chain */
export const MULTICALL3_ADDRESS = "0xca11bde05977b3631167028862be2a173976ca11" as const;

export const multicall3Abi = [
  {
    type: "function", name: "aggregate3", stateMutability: "payable",
    inputs: [{ name: "calls", type: "tuple[]", components: [{ name: "target", type: "address" }, { name: "allowFailure", type: "bool" }, { name: "callData", type: "bytes" }] }],
    outputs: [{ name: "returnData", type: "tuple[]", components: [{ name: "success", type: "bool" }, { name: "returnData", type: "bytes" }] }],
  },
  { type: "function", name: "getChainId", stateMutability: "view", inputs: [], outputs: [{ name: "chainid", type: "uint256" }] },
  { type: "function", name: "getBlockNumber", stateMutability: "view", inputs: [], outputs: [{ name: "blockNumber", type: "uint256" }] },
  { type: "function", name: "getCurrentBlockTimestamp", stateMutability: "view", inputs: [], outputs: [{ name: "timestamp", type: "uint256" }] },
  { type: "function", name: "getEthBalance", stateMutability: "view", inputs: [{ name: "addr", type: "address" }], outputs: [{ name: "balance", type: "uint256" }] },
] as const;

/** the CryptoPunks market (the vault buys from it) */
export const PUNKS_ADDRESS = "0xb47e3cd837ddf8e4c57f05d70ab865de6e193bbb" as const;

export const punksAbi = [
  {
    type: "function", name: "punksOfferedForSale", stateMutability: "view", inputs: [{ name: "", type: "uint256" }],
    outputs: [
      { name: "isForSale", type: "bool" }, { name: "punkIndex", type: "uint256" }, { name: "seller", type: "address" },
      { name: "minValue", type: "uint256" }, { name: "onlySellTo", type: "address" },
    ],
  },
  { type: "function", name: "punkIndexToAddress", stateMutability: "view", inputs: [{ name: "", type: "uint256" }], outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
] as const;

/** BuyMeAPunk: only ownerOf and balanceOf are read */
export const erc721Abi = [
  { type: "function", name: "ownerOf", stateMutability: "view", inputs: [{ name: "id", type: "uint256" }], outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "owner", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
] as const;
