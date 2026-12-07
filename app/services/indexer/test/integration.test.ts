// End to end against a local anvil: deploy, mint (public, BMAP, founder, free public), list, bid,
// buy, transfer, accept a bid, unlist, withdraw a bid, set the renderer, let the vault buy a punk,
// and check every endpoint of app/shared/api.ts against the chain.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { Activity, CatDetail, CatSummary, Stats } from "../../../shared/api.ts";
import { Chain, deployAll, ETH, Holder, PUNKS, W, type Deployment } from "./chain.ts";
import { get, startIndexer, synced } from "./util.ts";
import type { Service } from "../src/main.ts";

const port = 20000 + Math.floor(Math.random() * 5000);
let chain: Chain;
let d: Deployment;
let svc: Service;
let acc: Record<string, string>;
const txOf: Record<string, string> = {};

before(async () => {
  chain = await Chain.start(port);
  const a = await chain.accounts();
  acc = { deployer: a[0]!, aliceWallet: a[1]!, buyer: a[2]!, bidder: a[3]!, payee: a[4]!, bmapHolder: a[5]!, relayer: a[6]!, punkSeller: a[7]! };
  d = await deployAll(chain, acc.deployer!);
});

after(async () => {
  await svc?.stop();
  chain?.stop();
});

describe("indexer against anvil", () => {
  let alice: Holder, bob: Holder, carol: Holder, dave: Holder, founder: Holder, bmapper: Holder;

  test("backfill: mints made before the indexer starts", async () => {
    alice = new Holder(chain, d);
    bob = new Holder(chain, d);
    carol = new Holder(chain, d);
    dave = new Holder(chain, d);
    bmapper = new Holder(chain, d);
    founder = new Holder(chain, d, d.founderSeed);

    await alice.mint(acc.aliceWallet!);                      // id 0, public
    await alice.mint(acc.aliceWallet!);                      // id 1, public
    await bmapper.claimBmap(acc.bmapHolder!, 7);                    // id 2, bmap
    const slot = 1;
    await chain.send({ from: acc.relayer!, to: d.collection, data: W.calldata.claimFounder(slot, d.founderKeys[slot]!, d.tree.proof(slot)) }); // id 3
    founder.adopt(3, { ctx: W.founderContext(d.where, slot), n: 0, key: d.founderKeys[slot]! });

    svc = await startIndexer(chain, d);
    const stats: Stats = await synced(svc, chain);
    assert.deepEqual(stats.minted, { public: 2, bmap: 1, founder: 1, total: 4 });
    assert.deepEqual(stats.reserved, { bmap: 5, founder: 3 });
    assert.equal(stats.maxSupply, 10000);
    assert.equal(stats.publicSupply, 10000 - 5 - 3);
    assert.equal(stats.publicMinted, 2);
    assert.equal(stats.targetDuration, 86400);
    assert.equal(stats.pacePrice, (ETH / 50n).toString());
    assert.equal(stats.maxPrice, ETH.toString());
    assert.equal(stats.doubling, 150);
    assert.equal(stats.mintWindow, 172800);
    assert.equal(stats.mintOpen, true);
    assert.equal(stats.mintStart, Number(await chain.uint(d.collection, "mintStart()")));
    assert.equal(stats.rendererSet, false);

    const cats = (await get(svc.port, "/api/cats.json")).body.cats as CatSummary[];
    assert.deepEqual(cats.map((c) => c.id), [0, 1, 2, 3]);
    const kinds = await Promise.all([0, 1, 2, 3].map(async (id) => ((await get(svc.port, `/api/cat/${id}.json`)).body as CatDetail).mintKind));
    assert.deepEqual(kinds, ["public", "public", "bmap", "founder"]);
  });

  test("live: list, bid, buy, transfer, accept bid, unlist, withdraw bid", async () => {
    // list 0 at 0.5 ETH (the piece moves to alice's next key, no transfer activity)
    txOf.list0 = (await alice.list(acc.relayer!, 0, ETH / 2n, acc.payee!)).transactionHash;
    let stats: Stats = await synced(svc, chain);
    assert.equal(stats.market.floor, (ETH / 2n).toString());
    assert.equal(stats.market.listed, 1);

    // bid 0.3 ETH on 1 for dave's key
    const daveKey = dave.pieceKey(1);
    const bidReceipt = await chain.send({ from: acc.bidder!, to: d.collection, data: W.calldata.bid(1, daveKey.key), value: (3n * ETH) / 10n });
    const bidBlock = await chain.rpc("eth_getBlockByNumber", [bidReceipt.blockNumber, false]);
    await synced(svc, chain);
    let c1 = (await get(svc.port, "/api/cat/1.json")).body as CatDetail;
    assert.deepEqual(c1.bid, { amount: ((3n * ETH) / 10n).toString(), bidder: acc.bidder, lockedUntil: Number(BigInt(bidBlock.timestamp)) + 3600 });

    // bob buys 0 at the listed price
    const bobKey = bob.pieceKey(0);
    txOf.buy0 = (await chain.send({ from: acc.buyer!, to: d.collection, data: W.calldata.buy(0, bobKey.key), value: ETH / 2n })).transactionHash;
    bob.adopt(0, bobKey);
    stats = await synced(svc, chain);
    assert.equal(stats.market.floor, null);
    assert.equal(stats.market.listed, 0);
    assert.equal(stats.market.volume, (ETH / 2n).toString());
    assert.equal(stats.market.sales24h, 1);
    const c0 = (await get(svc.port, "/api/cat/0.json")).body as CatDetail;
    assert.equal(c0.listing, null);
    assert.equal(c0.lastSale?.price, (ETH / 2n).toString());
    assert.equal(c0.lastSale?.tx, txOf.buy0);
    assert.equal(c0.key, await chain.call(d.collection, W.encodeCall("keyOf(uint256)", [W.u256(0)])));
    assert.equal(c0.keyTag, bobKey.key.slice(2, 18));
    assert.deepEqual(c0.history.map((h) => h.kind), ["sale", "list", "mint"]);

    // the BMAP holder gives 2 to carol
    const carolKey = carol.pieceKey(2);
    await bmapper.transfer(acc.relayer!, 2, carolKey.key);
    carol.adopt(2, carolKey);
    // alice accepts dave's bid on 1
    txOf.accept1 = (await alice.acceptBid(acc.relayer!, 1, (3n * ETH) / 10n, acc.payee!)).transactionHash;
    dave.adopt(1, daveKey);
    // the founder lists 3, then cancels by a transfer to a fresh key of his own
    await founder.list(acc.relayer!, 3, 2n * ETH, acc.payee!);
    await founder.transfer(acc.relayer!, 3, founder.pieceKey(3).key);
    // a bid on 3, withdrawn after the lock
    await chain.send({ from: acc.bidder!, to: d.collection, data: W.calldata.bid(3, dave.pieceKey(3).key), value: ETH / 10n });
    await chain.increaseTime(3601);
    await chain.send({ from: acc.bidder!, to: d.collection, data: W.calldata.withdrawBid(3) });

    stats = await synced(svc, chain);
    assert.equal(stats.market.volume, ((ETH * 8n) / 10n).toString());
    assert.equal(stats.market.sales24h, 2);
    c1 = (await get(svc.port, "/api/cat/1.json")).body as CatDetail;
    assert.equal(c1.bid, null);
    assert.equal(c1.keyTag, daveKey.key.slice(2, 18));
    assert.equal(c1.history[0]!.kind, "sale");
    assert.equal(c1.history[0]!.actor, acc.bidder);
    assert.equal(c1.history[0]!.tx, txOf.accept1);
    const c2 = (await get(svc.port, "/api/cat/2.json")).body as CatDetail;
    assert.deepEqual(c2.history.map((h) => h.kind), ["transfer", "mint"]);
    const c3 = (await get(svc.port, "/api/cat/3.json")).body as CatDetail;
    assert.deepEqual(c3.history.map((h) => h.kind), ["bidWithdrawn", "bid", "unlist", "list", "mint"]);
    assert.equal(c3.bid, null);
    assert.equal(c3.mintPrice, "0");
  });

  test("free public mint far behind the pace, BMAP claim, then the public window closes", async () => {
    await chain.increaseTime(30 * 3600);
    assert.equal(await chain.uint(d.collection, "price()"), 0n);
    const { id } = await alice.mint(acc.aliceWallet!);       // id 4, public at price 0
    const id5 = await bmapper.claimBmap(acc.bmapHolder!, 8);        // id 5, bmap
    const stats: Stats = await synced(svc, chain);
    assert.deepEqual(stats.minted, { public: 3, bmap: 2, founder: 1, total: 6 });
    const c4 = (await get(svc.port, `/api/cat/${id}.json`)).body as CatDetail;
    const c5 = (await get(svc.port, `/api/cat/${id5}.json`)).body as CatDetail;
    assert.equal(c4.mintPrice, "0");
    assert.equal(c4.mintKind, "public");
    assert.equal(c5.mintKind, "bmap");
    assert.equal(stats.mintOpen, true);
    await chain.increaseTime(20 * 3600);                            // past mintStart + MINT_WINDOW
    assert.equal((await synced(svc, chain)).mintOpen, false);
  });

  test("renderer and vault punk purchase", async () => {
    // mints at the pace price bring only cents: fund the vault directly and let the deposit vest
    await chain.send({ from: acc.deployer!, to: d.vault, value: 2n * ETH });
    await chain.increaseTime(3601);
    const r = await chain.deploy(acc.deployer!, "Mocks.sol", "MockRenderer");
    await chain.send({ from: acc.deployer!, to: d.collection, data: W.encodeCall("setRenderer(address)", [W.addr(r.address)]) });
    await chain.send({ from: acc.deployer!, to: PUNKS, data: W.encodeCall("give(uint256,address)", [W.u256(42), W.addr(acc.punkSeller!)]) });
    await chain.send({ from: acc.punkSeller!, to: PUNKS, data: W.encodeCall("offerPunkForSale(uint256,uint256)", [W.u256(42), W.u256(ETH)]) });
    const buyTx = await chain.send({ from: acc.relayer!, to: d.vault, data: W.encodeCall("buy(uint256,uint256)", [W.u256(42), W.u256(ETH)]) });
    const stats: Stats = await synced(svc, chain);
    assert.equal(stats.rendererSet, true);
    assert.deepEqual(stats.vault.punks, [42]);
    assert.equal(stats.vault.balance, (await chain.balance(d.vault)).toString());
    assert.equal(stats.vault.spendable, (await chain.uint(d.vault, "spendable()")).toString());
    const act = (await get(svc.port, "/api/activity.json")).body.items as Activity[];
    assert.deepEqual(act[0], { kind: "punkBought", id: 42, price: ETH.toString(), actor: acc.relayer, tx: buyTx.transactionHash, block: Number(BigInt(buyTx.blockNumber)), at: act[0]!.at });
  });

  test("cats, traits, ranks and seeds match the chain", async () => {
    const r = await get(svc.port, "/api/cats.json");
    const cats = r.body.cats as CatSummary[];
    assert.equal(cats.length, 6);
    assert.deepEqual(cats.map((c) => c.rank).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);
    for (const c of cats) {
      const detail = (await get(svc.port, `/api/cat/${c.id}.json`)).body as CatDetail;
      assert.equal(detail.seed, await chain.call(d.collection, W.encodeCall("seedOf(uint256)", [W.u256(c.id)])));
      assert.equal(detail.key, await chain.call(d.collection, W.encodeCall("keyOf(uint256)", [W.u256(c.id)])));
      assert.equal(detail.keyTag, detail.key.slice(2, 18));
      assert.equal(detail.traitCount, Object.values(detail.traits).filter((v) => v !== null).length);
      assert.deepEqual({ ...detail, seed: undefined, key: undefined, mintedAt: undefined, mintPrice: undefined, mintKind: undefined, history: undefined, block: undefined, updatedAt: undefined },
        { ...c, seed: undefined, key: undefined, mintedAt: undefined, mintPrice: undefined, mintKind: undefined, history: undefined, block: undefined, updatedAt: undefined });
    }
    const traits = (await get(svc.port, "/api/traits.json")).body;
    for (const slot of ["type", "head", "eyes", "mouth", "neck", "mark", "coat"]) {
      const total = Object.values(traits.counts[slot] as Record<string, number>).reduce((a, b) => a + b, 0);
      assert.equal(total, 6, `counts of ${slot}`);
    }
  });

  test("activity feed and pagination", async () => {
    const page = (await get(svc.port, "/api/activity.json")).body;
    const items = page.items as Activity[];
    // 6 mints, 2 lists, 2 sales, 2 bids, 1 withdrawal, 1 transfer (2 to carol), 1 unlist (3 moved while listed), 1 punk
    const count = (k: string): number => items.filter((a) => a.kind === k).length;
    assert.equal(count("mint"), 6);
    assert.equal(count("list"), 2);
    assert.equal(count("unlist"), 1);
    assert.equal(count("sale"), 2);
    assert.equal(count("bid"), 2);
    assert.equal(count("bidWithdrawn"), 1);
    assert.equal(count("transfer"), 1);
    assert.equal(count("punkBought"), 1);
    for (let i = 1; i < items.length; i++) assert.ok(items[i - 1]!.block >= items[i]!.block, "newest first");
    const mid = items[5]!.block;
    const older = (await get(svc.port, `/api/activity.json?before=${mid}`)).body.items as Activity[];
    assert.ok(older.length > 0 && older.every((a) => a.block < mid));
    assert.deepEqual(older, items.filter((a) => a.block < mid));
    const bad = await get(svc.port, "/api/activity.json?before=abc");
    assert.equal(bad.status, 400);
  });

  test("HTTP: cache policy, ETag/304, precompressed variants, errors", async () => {
    const plain = await get(svc.port, "/api/cats.json");
    assert.equal(plain.headers["content-type"], "application/json; charset=utf-8");
    assert.match(plain.headers["cache-control"]!, /max-age=5, stale-while-revalidate/);
    assert.equal(plain.headers.vary, "Accept-Encoding");
    const br = await get(svc.port, "/api/cats.json", { "accept-encoding": "gzip, deflate, br" });
    const gz = await get(svc.port, "/api/cats.json", { "accept-encoding": "gzip" });
    assert.equal(br.headers["content-encoding"], "br");
    assert.equal(gz.headers["content-encoding"], "gzip");
    assert.deepEqual(br.body, plain.body);
    assert.deepEqual(gz.body, plain.body);
    const etag = br.headers.etag!;
    const nm = await get(svc.port, "/api/cats.json", { "accept-encoding": "br", "if-none-match": etag });
    assert.equal(nm.status, 304);
    assert.equal(nm.raw.length, 0);
    // an ETag weakened by a proxy, or of another encoding, still matches
    assert.equal((await get(svc.port, "/api/cats.json", { "if-none-match": `W/${gz.headers.etag}` })).status, 304);

    assert.match((await get(svc.port, "/api/stats.json")).headers["cache-control"]!, /max-age=2\b/);
    assert.match((await get(svc.port, "/api/activity.json")).headers["cache-control"]!, /max-age=2\b/);
    assert.match((await get(svc.port, "/api/cat/0.json")).headers["cache-control"]!, /max-age=5\b/);
    const missing = await get(svc.port, "/api/cat/9999.json");
    assert.equal(missing.status, 404);
    assert.match(missing.headers["cache-control"]!, /max-age=5/);
    assert.equal((await get(svc.port, "/api/cat/01.json")).status, 404);
    assert.equal((await get(svc.port, "/api/nope.json")).status, 404);
    const health = await get(svc.port, "/healthz");
    assert.equal(health.status, 200);
    assert.equal(health.body.synced, true);
  });

  test("restart: the index is rebuilt from SQLite without rescanning", async () => {
    const before = (await get(svc.port, "/api/cats.json")).body.cats;
    const dbPath = svc.cfg.dbPath;
    await svc.stop();
    svc = await startIndexer(chain, d, { dbPath });
    await synced(svc, chain);
    assert.deepEqual((await get(svc.port, "/api/cats.json")).body.cats, before);
  });
});
