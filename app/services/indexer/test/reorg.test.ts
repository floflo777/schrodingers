// Reorgs simulated with anvil snapshots: index a branch, revert the chain to an earlier state, build
// a different branch, and check that the API forgets the abandoned blocks.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Activity, CatDetail, CatSummary, Stats } from "../../../shared/api.ts";
import { Chain, deployAll, ETH, Holder, W, sleep, type Deployment } from "./chain.ts";
import { get, startIndexer, synced } from "./util.ts";
import type { Service } from "../src/main.ts";

let chain: Chain;
let d: Deployment;
let svc: Service;
let acc: string[];
const logs: string[] = [];

before(async () => {
  chain = await Chain.start(25000 + Math.floor(Math.random() * 5000));
  acc = await chain.accounts();
  d = await deployAll(chain, acc[0]!);
});

after(async () => {
  await svc?.stop();
  chain?.stop();
});

/** waits until the API satisfies `ok` */
async function until(what: string, ok: () => Promise<boolean>, timeoutMs = 15000): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await ok()) return;
    await sleep(30);
  }
  throw new Error(`timeout waiting for ${what} (last error: ${svc.indexer.lastError})`);
}

test("a longer competing branch replaces indexed blocks", async () => {
  const alice = new Holder(chain, d), bob = new Holder(chain, d);
  await alice.mint(acc[1]!);   // 0
  await alice.mint(acc[1]!);   // 1
  svc = await startIndexer(chain, d, { reorgDepth: 16 }, logs);
  await synced(svc, chain);

  const snap = await chain.rpc<string>("evm_snapshot", []);
  const forkPoint = await chain.blockNumber();
  // branch A: alice mints 2 and lists 0
  const a2 = await alice.mint(acc[1]!);
  await alice.list(acc[6]!, 0, ETH, acc[4]!);
  let stats: Stats = await synced(svc, chain);
  assert.equal(stats.minted.total, 3);
  assert.equal(stats.market.listed, 1);
  const keyA = ((await get(svc.port, "/api/cat/2.json")).body as CatDetail).key;

  // branch B: from the fork point, bob mints 2 from another wallet, and the chain grows past A
  assert.equal(await chain.rpc("evm_revert", [snap]), true);
  assert.equal(await chain.blockNumber(), forkPoint);
  await bob.mint(acc[2]!);
  for (let i = 0; i < 4; i++) await chain.rpc("evm_mine", []);
  stats = await synced(svc, chain);
  await until("branch B indexed", async () => ((await get(svc.port, "/api/cat/2.json")).body as CatDetail).key !== keyA);

  stats = (await get(svc.port, "/api/stats.json")).body;
  assert.equal(stats.minted.total, 3);
  assert.equal(stats.market.listed, 0);
  assert.equal(stats.market.floor, null);
  const c2 = (await get(svc.port, "/api/cat/2.json")).body as CatDetail;
  assert.equal(c2.key, await chain.call(d.collection, W.encodeCall("keyOf(uint256)", [W.u256(2)])));
  assert.notEqual(c2.key, keyA);
  assert.equal(c2.seed, await chain.call(d.collection, W.encodeCall("seedOf(uint256)", [W.u256(2)])));
  const c0 = (await get(svc.port, "/api/cat/0.json")).body as CatDetail;
  assert.equal(c0.listing, null);
  assert.deepEqual(c0.history.map((h) => h.kind), ["mint"]);
  const items = (await get(svc.port, "/api/activity.json")).body.items as Activity[];
  assert.ok(!items.some((a) => a.tx === a2.receipt.transactionHash), "abandoned mint is gone from the feed");
  assert.equal(items.filter((a) => a.kind === "list").length, 0);
  assert.ok(logs.some((l) => l.startsWith(`reorg: rolling back to block ${forkPoint}`)), logs.join("\n"));
});

test("a shorter branch: the indexed tip disappears", async () => {
  const carol = new Holder(chain, d);
  const snap = await chain.rpc<string>("evm_snapshot", []);
  await carol.mint(acc[3]!);   // 3
  await carol.mint(acc[3]!);   // 4
  let stats: Stats = await synced(svc, chain);
  assert.equal(stats.minted.total, 5);

  // revert without mining: the node's head is now below the indexed tip
  await chain.rpc("evm_revert", [snap]);
  const head = await chain.blockNumber();
  logs.length = 0;
  await until("rollback to the shorter chain", async () => {
    const s = (await get(svc.port, "/api/stats.json")).body as Stats;
    return s.block === head && s.minted.total === 3;
  });
  const cats = (await get(svc.port, "/api/cats.json")).body.cats as CatSummary[];
  assert.deepEqual(cats.map((c) => c.id), [0, 1, 2]);
  assert.equal((await get(svc.port, "/api/cat/3.json")).status, 404);
  assert.ok(logs.some((l) => l.startsWith(`reorg: rolling back to block ${head}`)), logs.join("\n"));

  // the chain moves on and the indexer follows it again
  await carol.mint(acc[3]!);   // 3 again, different key
  stats = await synced(svc, chain);
  assert.equal(stats.minted.total, 4);
  assert.equal(((await get(svc.port, "/api/cat/3.json")).body as CatDetail).key,
    await chain.call(d.collection, W.encodeCall("keyOf(uint256)", [W.u256(3)])));
});
