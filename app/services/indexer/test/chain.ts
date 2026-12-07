// Local chain helpers for the tests: compile the contracts with forge, run anvil, deploy the
// collection with its mocks, and drive signed actions with test/reference/wots.js (the reference WOTS code).

import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error untyped reference implementation shared with the old page (test/reference/wots.js)
import * as W0 from "../../../packages/core/test/reference/wots.js";

export type Hex = `0x${string}`;

/** the parts of test/reference/wots.js the tests use */
interface Wots {
  keccakHex(data: Uint8Array): Hex;
  hexToBytes(hex: string): Uint8Array;
  utf8(s: string): Uint8Array;
  u256(v: bigint | number): Uint8Array;
  b32(hex: string): Uint8Array;
  addr(a: string): Uint8Array;
  encodeCall(signature: string, words?: Uint8Array[]): Hex;
  masterSeed(phrase: string): Hex;
  generatePhrase(): string;
  mintContext(where: Where, minter: string): Hex;
  founderContext(where: Where, slot: number): Hex;
  pieceContext(where: Where, id: number): Hex;
  fingerprint(seed: Hex, ctx: Hex, n: number): Hex;
  sign(seed: Hex, ctx: Hex, n: number, message: Hex): Hex[];
  messageTransfer(a: Where & { id: number; currentKey: Hex; newKey: Hex }): Hex;
  messageList(a: Where & { id: number; currentKey: Hex; price: bigint; payee: string; nextKey: Hex }): Hex;
  messageAcceptBid(a: Where & { id: number; currentKey: Hex; minPrice: bigint; payee: string; nextKey: Hex }): Hex;
  founderTree(keys: Hex[]): { root: Hex; proof(slot: number): Hex[] };
  calldata: {
    mint(key: Hex): Hex;
    claimBmap(bmapId: number, key: Hex): Hex;
    claimFounder(slot: number, key: Hex, proof: Hex[]): Hex;
    transfer(id: number, newKey: Hex, sig: Hex[]): Hex;
    list(id: number, price: bigint, payee: string, nextKey: Hex, sig: Hex[]): Hex;
    acceptBid(id: number, minPrice: bigint, payee: string, nextKey: Hex, sig: Hex[]): Hex;
    buy(id: number, key: Hex): Hex;
    bid(id: number, key: Hex): Hex;
    withdrawBid(id: number): Hex;
  };
}
export interface Where { chainId: bigint; collection: string }
export const W = W0 as unknown as Wots;

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, "..", "..", "..", "..");
const CONTRACTS = join(HERE, "contracts");
export const PUNKS = "0xb47e3cd837ddf8e4c57f05d70ab865de6e193bbb";
export const MULTICALL = "0xca11bde05977b3631167028862be2a173976ca11";
export const ETH = 10n ** 18n;

const bin = (name: string): string => {
  const local = join(homedir(), ".foundry", "bin", name);
  return existsSync(local) ? local : name;
};

let compiled = false;
/** compiles a fresh copy of src/ plus test/contracts/Mocks.sol into test/contracts/out */
export function compile(): void {
  if (compiled) return;
  const gen = join(CONTRACTS, "gen");
  mkdirSync(gen, { recursive: true });
  for (const f of ["WOTS.sol", "Collection.sol", "PunkVault.sol"]) copyFileSync(join(ROOT, "src", f), join(gen, f));
  const r = spawnSync(bin("forge"), ["build", "--root", CONTRACTS], { encoding: "utf8" });
  if (r.status !== 0) throw new Error("forge build failed:\n" + r.stdout + r.stderr);
  compiled = true;
}

function artifact(file: string, name: string): { bytecode: { object: Hex }; deployedBytecode: { object: Hex } } {
  compile();
  return JSON.parse(readFileSync(join(CONTRACTS, "out", file, `${name}.json`), "utf8"));
}

export interface Receipt { blockNumber: string; contractAddress: string | null; status: string; transactionHash: Hex }

export class Chain {
  readonly url: string;
  private readonly proc: ReturnType<typeof spawn>;
  private id = 1;

  private constructor(url: string, proc: ReturnType<typeof spawn>) {
    this.url = url;
    this.proc = proc;
  }

  static async start(port: number): Promise<Chain> {
    const proc = spawn(bin("anvil"), ["--hardfork", "cancun", "--port", String(port), "--silent"], { stdio: "ignore" });
    const chain = new Chain(`http://127.0.0.1:${port}`, proc);
    for (let i = 0; i < 100; i++) {
      try { await chain.rpc("eth_chainId", []); return chain; } catch { await sleep(100); }
    }
    proc.kill();
    throw new Error("anvil does not answer");
  }

  stop(): void { this.proc.kill(); }

  async rpc<T = any>(method: string, params: unknown[]): Promise<T> {
    const res = await fetch(this.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: this.id++, method, params }) });
    const body = (await res.json()) as { result?: T; error?: { message: string } };
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result as T;
  }

  /** sends from an unlocked anvil account and waits for a successful receipt */
  async send(tx: { from: string; to?: string; data?: string; value?: bigint }): Promise<Receipt> {
    const hash = await this.rpc<Hex>("eth_sendTransaction", [{ ...tx, value: tx.value === undefined ? undefined : `0x${tx.value.toString(16)}` }]);
    for (let i = 0; i < 400; i++) {
      const r = await this.rpc<Receipt | null>("eth_getTransactionReceipt", [hash]);
      if (r) {
        if (r.status !== "0x1") throw new Error(`transaction reverted ${hash}`);
        return r;
      }
      await sleep(25);
    }
    throw new Error(`no receipt for ${hash}`);
  }

  async call(to: string, data: string): Promise<Hex> {
    return this.rpc<Hex>("eth_call", [{ to, data }, "latest"]);
  }
  async uint(to: string, signature: string, words: Uint8Array[] = []): Promise<bigint> {
    return BigInt(await this.call(to, W.encodeCall(signature, words)));
  }
  async blockNumber(): Promise<number> { return Number(BigInt(await this.rpc("eth_blockNumber", []))); }
  async balance(a: string): Promise<bigint> { return BigInt(await this.rpc("eth_getBalance", [a, "latest"])); }
  async accounts(): Promise<string[]> { return (await this.rpc<string[]>("eth_accounts", [])).map((a) => a.toLowerCase()); }
  async increaseTime(seconds: number): Promise<void> {
    await this.rpc("evm_increaseTime", [seconds]);
    await this.rpc("evm_mine", []);
  }

  async deploy(from: string, file: string, name: string, ctor: Uint8Array[] = []): Promise<{ address: string; block: number }> {
    const data = artifact(file, name).bytecode.object + ctor.map((w) => Buffer.from(w).toString("hex")).join("");
    const r = await this.send({ from, data });
    return { address: r.contractAddress!.toLowerCase(), block: Number(BigInt(r.blockNumber)) };
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** CREATE address of `from` at `nonce` */
export function createAddress(from: string, nonce: bigint): string {
  const a = [...W.hexToBytes(from)];
  const nb: number[] = [];
  for (let n = nonce; n > 0n; n >>= 8n) nb.unshift(Number(n & 0xffn));
  const enc = nb.length === 0 ? [0x80] : nb.length === 1 && nb[0]! < 0x80 ? nb : [0x80 + nb.length, ...nb];
  const body = [0x94, ...a, ...enc];
  return "0x" + W.keccakHex(new Uint8Array([0xc0 + body.length, ...body])).slice(26);
}

export interface Deployment {
  chainId: bigint;
  collection: string;
  vault: string;
  bmap: string;
  deployBlock: number;
  founderSeed: Hex;
  founderKeys: Hex[];
  tree: { root: Hex; proof(slot: number): Hex[] };
  where: Where;
}

/** deploys MockBmap, PunkVault, MockPunks (at the real address), Multicall3 and the Collection */
export async function deployAll(chain: Chain, deployer: string, opts: { bmapReserve?: number; founderSlots?: number } = {}): Promise<Deployment> {
  const multicallCode = readFileSync(join(HERE, "fixtures", "multicall3.hex"), "utf8").trim();
  await chain.rpc("anvil_setCode", [MULTICALL, multicallCode]);
  await chain.rpc("anvil_setCode", [PUNKS, artifact("Mocks.sol", "MockPunks").deployedBytecode.object]);
  const chainId = BigInt(await chain.rpc("eth_chainId", []));
  const bmap = (await chain.deploy(deployer, "Mocks.sol", "MockBmap")).address;
  const vault = (await chain.deploy(deployer, "PunkVault.sol", "PunkVault")).address;
  // founder keys depend on the collection address through their context: predict it
  const nonce = BigInt(await chain.rpc("eth_getTransactionCount", [deployer, "latest"]));
  const predicted = createAddress(deployer, nonce);
  const founderSeed = W.masterSeed(W.generatePhrase());
  const where = { chainId, collection: predicted };
  const founderKeys = Array.from({ length: opts.founderSlots ?? 3 }, (_, slot) => W.fingerprint(founderSeed, W.founderContext(where, slot), 0));
  const tree = W.founderTree(founderKeys);
  const c = await chain.deploy(deployer, "Collection.sol", "Collection", [
    W.addr(vault), W.addr(bmap), W.u256(opts.bmapReserve ?? 5), W.u256(founderKeys.length), W.b32(tree.root), W.u256(0),
  ]);
  if (c.address !== predicted) throw new Error("collection address prediction failed");
  return { chainId, collection: c.address, vault, bmap, deployBlock: c.block, founderSeed, founderKeys, tree, where };
}

/**
 * A holder of one phrase: derives keys like the page does. Each piece's owning key is tracked here
 * (context + index) so tests can sign actions without scanning the chain.
 */
export class Holder {
  readonly seed: Hex;
  private readonly d: Deployment;
  private readonly chain: Chain;
  private readonly next = new Map<string, number>();       // ctx -> next unused key index
  readonly owned = new Map<number, { ctx: Hex; n: number; key: Hex }>();

  constructor(chain: Chain, d: Deployment, seed: Hex = W.masterSeed(W.generatePhrase())) {
    this.chain = chain;
    this.d = d;
    this.seed = seed;
  }

  /** a fresh key in `ctx` (never reused by this holder) */
  key(ctx: Hex): { ctx: Hex; n: number; key: Hex } {
    const n = this.next.get(ctx) ?? 0;
    this.next.set(ctx, n + 1);
    return { ctx, n, key: W.fingerprint(this.seed, ctx, n) };
  }

  pieceKey(id: number): { ctx: Hex; n: number; key: Hex } {
    return this.key(W.pieceContext(this.d.where, id));
  }

  async mint(wallet: string): Promise<{ id: number; receipt: Receipt }> {
    const k = this.key(W.mintContext(this.d.where, wallet));
    const price = await this.chain.uint(this.d.collection, "price()");
    const id = Number(await this.chain.uint(this.d.collection, "totalSupply()"));
    const receipt = await this.chain.send({ from: wallet, to: this.d.collection, data: W.calldata.mint(k.key), value: (price * 105n) / 100n + 1n });
    this.owned.set(id, k);
    return { id, receipt };
  }

  async claimBmap(wallet: string, bmapId: number): Promise<number> {
    await this.chain.send({ from: wallet, to: this.d.bmap, data: W.encodeCall("set(uint256,address)", [W.u256(bmapId), W.addr(wallet)]) });
    const k = this.key(W.mintContext(this.d.where, wallet));
    const id = Number(await this.chain.uint(this.d.collection, "totalSupply()"));
    await this.chain.send({ from: wallet, to: this.d.collection, data: W.calldata.claimBmap(bmapId, k.key) });
    this.owned.set(id, k);
    return id;
  }

  private sign(id: number, message: Hex): Hex[] {
    const o = this.owned.get(id);
    if (!o) throw new Error(`holder does not own piece ${id}`);
    return W.sign(this.seed, o.ctx, o.n, message);
  }

  async list(relayer: string, id: number, price: bigint, payee: string): Promise<Receipt> {
    const cur = this.owned.get(id)!.key;
    const next = this.pieceKey(id);
    const m = W.messageList({ ...this.d.where, id, currentKey: cur, price, payee, nextKey: next.key });
    const r = await this.chain.send({ from: relayer, to: this.d.collection, data: W.calldata.list(id, price, payee, next.key, this.sign(id, m)) });
    this.owned.set(id, next);
    return r;
  }

  async transfer(relayer: string, id: number, newKey: Hex): Promise<Receipt> {
    const cur = this.owned.get(id)!.key;
    const m = W.messageTransfer({ ...this.d.where, id, currentKey: cur, newKey });
    const r = await this.chain.send({ from: relayer, to: this.d.collection, data: W.calldata.transfer(id, newKey, this.sign(id, m)) });
    this.owned.delete(id);
    return r;
  }

  async acceptBid(relayer: string, id: number, minPrice: bigint, payee: string): Promise<Receipt> {
    const cur = this.owned.get(id)!.key;
    const next = this.pieceKey(id);
    const m = W.messageAcceptBid({ ...this.d.where, id, currentKey: cur, minPrice, payee, nextKey: next.key });
    const r = await this.chain.send({ from: relayer, to: this.d.collection, data: W.calldata.acceptBid(id, minPrice, payee, next.key, this.sign(id, m)) });
    this.owned.delete(id);
    return r;
  }

  /** takes ownership of a key this holder derived (after buying or receiving the piece) */
  adopt(id: number, k: { ctx: Hex; n: number; key: Hex }): void { this.owned.set(id, k); }
}
