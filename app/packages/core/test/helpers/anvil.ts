// Local anvil, raw JSON-RPC and contract deployment for the integration tests. Port of
// the first page's test helpers (startAnvil, deployAll), compiling into test/contracts/ of this package so nothing
// outside app/packages/core is written.

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addr, b32, bytesToHex, founderTree, hexToBytes, keccakHex, normalizeAddress, u256, type Hex, type Where } from "../../src/index.ts";
import type { Eip1193Request } from "../../src/reader.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
export const CORE = join(HERE, "..", "..");
export const ROOT = join(CORE, "..", "..", "..");
const CONTRACTS = join(CORE, "test", "contracts");
export const PUNKS = "0xb47e3cd837ddf8e4c57f05d70ab865de6e193bbb";
export const MULTICALL = "0xca11bde05977b3631167028862be2a173976ca11";
export const ETH = 10n ** 18n;

function foundryBin(name: string): string {
  const local = join(homedir(), ".foundry", "bin", name);
  return existsSync(local) ? local : name;
}

let compiled = false;

/** copies src/*.sol and the Signer contract of test/Collection.t.sol into gen/, then forge build */
export function compileContracts(): void {
  if (compiled) return;
  const source = readFileSync(join(ROOT, "test", "Collection.t.sol"), "utf8");
  const start = source.indexOf("abstract contract Signer");
  if (start < 0) throw new Error("Signer contract not found in test/Collection.t.sol");
  let depth = 0;
  let end = -1;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) {
      end = i + 1;
      break;
    }
  }
  const gen = join(CONTRACTS, "gen");
  mkdirSync(gen, { recursive: true });
  for (const f of ["WOTS.sol", "Collection.sol", "PunkVault.sol"]) copyFileSync(join(ROOT, "src", f), join(gen, f));
  writeFileSync(join(gen, "Signer.sol"),
    "// SPDX-License-Identifier: MIT\n// Generated: copy of the Signer contract of test/Collection.t.sol.\npragma solidity 0.8.24;\n\nimport \"forge-std/Test.sol\";\n\n" + source.slice(start, end) + "\n");
  const r = spawnSync(foundryBin("forge"), ["build", "--root", CONTRACTS], { encoding: "utf8" });
  if (r.status !== 0) throw new Error("forge build failed:\n" + r.stdout + r.stderr);
  compiled = true;
}

function artifact(name: string): { bytecode: { object: string }; deployedBytecode: { object: string } } {
  compileContracts();
  const file = name === "Collection" || name === "PunkVault" ? name + ".sol" : "Harness.sol";
  return JSON.parse(readFileSync(join(CONTRACTS, "out", file, name + ".json"), "utf8"));
}

export interface Receipt {
  status: string;
  contractAddress: string | null;
  logs: { address: string; topics: string[]; data: string }[];
}

export interface Chain {
  url: string;
  rpc(method: string, params?: readonly unknown[]): Promise<any>;
  /** EIP-1193 request, for createMulticallReader */
  request: Eip1193Request;
  send(tx: { from: string; to?: string; data?: string; value?: bigint }): Promise<Receipt>;
  /** the error message if the transaction would fail, otherwise null */
  revertReason(tx: { from: string; to: string; data: string; value?: bigint }): Promise<string | null>;
  call(to: string, data: string): Promise<Hex>;
  deploy(from: string, name: string, ctorWords?: Uint8Array[]): Promise<string>;
  balance(a: string): Promise<bigint>;
  stop(): void;
}

const hexValue = (v: bigint | undefined) => (v === undefined ? undefined : "0x" + v.toString(16));

export async function startAnvil(port: number): Promise<Chain> {
  const url = `http://127.0.0.1:${port}`;
  const proc: ChildProcess = spawn(foundryBin("anvil"), ["--hardfork", "cancun", "--port", String(port), "--silent"], { stdio: "ignore" });
  let nextId = 1;
  async function rpc(method: string, params: readonly unknown[] = []): Promise<any> {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }) });
    const body = (await res.json()) as { result?: unknown; error?: { message: string; data?: unknown } };
    if (body.error) {
      const e = new Error(body.error.message) as Error & { data?: unknown };
      e.data = body.error.data;
      throw e;
    }
    return body.result;
  }
  async function send(tx: { from: string; to?: string; data?: string; value?: bigint }): Promise<Receipt> {
    const hash = await rpc("eth_sendTransaction", [{ ...tx, value: hexValue(tx.value) }]);
    let receipt: Receipt | null = null;
    for (let i = 0; i < 200 && !receipt; i++) {
      receipt = await rpc("eth_getTransactionReceipt", [hash]);
      if (!receipt) await new Promise((r) => setTimeout(r, 25));
    }
    if (!receipt || receipt.status !== "0x1") throw new Error("transaction failed " + hash);
    return receipt;
  }
  async function revertReason(tx: { from: string; to: string; data: string; value?: bigint }): Promise<string | null> {
    try {
      await rpc("eth_call", [{ ...tx, value: hexValue(tx.value) }, "latest"]);
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }
  const chain: Chain = {
    url,
    rpc,
    request: (args) => rpc(args.method, args.params ?? []),
    send,
    revertReason,
    call: (to, data) => rpc("eth_call", [{ to, data }, "latest"]),
    async deploy(from, name, ctorWords = []) {
      const data = artifact(name).bytecode.object + ctorWords.map((w) => bytesToHex(w).slice(2)).join("");
      const receipt = await send({ from, data });
      return receipt.contractAddress!.toLowerCase();
    },
    async balance(a) {
      return BigInt(await rpc("eth_getBalance", [a, "latest"]));
    },
    stop: () => proc.kill(),
  };
  for (let i = 0; i < 100; i++) {
    try {
      await rpc("eth_chainId", []);
      return chain;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  proc.kill();
  throw new Error("anvil does not answer");
}

/** address of a contract created by `from` with this nonce (CREATE) */
export function createAddress(from: string, nonce: bigint): string {
  const a = hexToBytes(normalizeAddress(from));
  let n = nonce;
  const nb: number[] = [];
  while (n > 0n) {
    nb.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  const enc = nb.length === 0 ? [0x80] : nb.length === 1 && nb[0]! < 0x80 ? nb : [0x80 + nb.length, ...nb];
  const body = [0x94, ...a, ...enc];
  return "0x" + keccakHex(new Uint8Array([0xc0 + body.length, ...body])).slice(26);
}

/** deploys everything: reference harness, fake BMAP, fake punks market, vault, collection */
export async function deployAll(chain: Chain, opts: { deployer: string; founderKeysFor: (where: Where) => Hex[]; bmapReserve?: number; mintStart?: number; multicall?: boolean }) {
  if (opts.multicall !== false) {
    await chain.rpc("anvil_setCode", [MULTICALL, readFileSync(join(CORE, "test", "fixtures", "multicall3.hex"), "utf8").trim()]);
  }
  const chainId = BigInt(await chain.rpc("eth_chainId", []));
  const harness = await chain.deploy(opts.deployer, "SignerHarness");
  const bmap = await chain.deploy(opts.deployer, "MockBmap");
  const vault = await chain.deploy(opts.deployer, "PunkVault");
  await chain.rpc("anvil_setCode", [PUNKS, artifact("MockPunks").deployedBytecode.object]);
  // founder keys depend on the context, hence on the contract address: predict it
  const nonce = BigInt(await chain.rpc("eth_getTransactionCount", [opts.deployer, "latest"]));
  const predicted = createAddress(opts.deployer, nonce);
  const founderKeys = opts.founderKeysFor({ chainId, collection: predicted });
  const tree = founderTree(founderKeys);
  const collection = await chain.deploy(opts.deployer, "Collection", [
    addr(vault), addr(bmap), u256(opts.bmapReserve ?? 808), u256(founderKeys.length), b32(tree.root), u256(opts.mintStart ?? 0),
  ]);
  return { chainId, harness, bmap, vault, collection, predicted, founderKeys, tree };
}
