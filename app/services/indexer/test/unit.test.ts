// Unit tests without a chain: ABI constants against the shared ABIs, Multicall3 coding, the price
// replay, rarity, event classification in the model and activity pagination.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SEL, TOPIC, decodeAggregate3, encAddress, encUint, encodeAggregate3, type Hex } from "../src/abi.ts";
import { cheapest, decodeOffer, punksNamed } from "../src/floor.ts";
import { decodeLog } from "../src/indexer.ts";
import { Model, type IndexedEvent } from "../src/model.ts";
import { rarityRanks } from "../src/rarity.ts";
import { PAGE_SIZE, Snapshot, type ChainState } from "../src/snapshot.ts";
import { ROOT, W } from "./chain.ts";

interface AbiItem { type: string; name?: string; inputs?: Array<{ type: string; components?: AbiItem["inputs"] }> }
const abi = (f: string): AbiItem[] => JSON.parse(readFileSync(join(ROOT, "app", "shared", f), "utf8"));
const typeOf = (i: { type: string; components?: AbiItem["inputs"] }): string =>
  i.type.startsWith("tuple") ? `(${i.components!.map(typeOf).join(",")})${i.type.slice(5)}` : i.type;
const signature = (x: AbiItem): string => `${x.name}(${(x.inputs ?? []).map(typeOf).join(",")})`;
const keccak = (s: string): Hex => W.keccakHex(W.utf8(s));

test("event topics match the shared ABIs", () => {
  const events = [...abi("collection.abi.json"), ...abi("vault.abi.json")].filter((x) => x.type === "event");
  for (const [name, topic] of Object.entries(TOPIC)) {
    const ev = events.find((e) => e.name === name);
    assert.ok(ev, `event ${name} missing from the ABI`);
    assert.equal(keccak(signature(ev)), topic, name);
  }
});

test("function selectors match the shared ABIs", () => {
  const fns = [...abi("collection.abi.json"), ...abi("vault.abi.json")].filter((x) => x.type === "function");
  const external: Record<string, string> = {
    getEthBalance: "getEthBalance(address)", aggregate3: "aggregate3((address,bool,bytes)[])",
  };
  for (const [name, sel] of Object.entries(SEL)) {
    const sig = external[name] ?? signature(fns.find((f) => f.name === name) ?? (() => { throw new Error(`${name} not in ABI`); })());
    assert.equal(keccak(sig).slice(0, 10), sel, name);
  }
});

test("aggregate3 encoding matches test/reference/wots.js and decoding reads (bool, bytes)[]", () => {
  const calls = [
    { target: "0x1111111111111111111111111111111111111111", data: "0x18160ddd" as Hex },
    { target: "0x2222222222222222222222222222222222222222", data: `0x82829f74${encUint(7)}` as Hex },
  ];
  const mine = encodeAggregate3(calls);
  const ref = W as unknown as {
    encodeAggregate3(c: Array<{ to: string; data: string }>): string;
    decodeAggregate3(hex: string, count: number): Array<{ success: boolean; data: string }>;
  };
  assert.equal(mine, ref.encodeAggregate3(calls.map((c) => ({ to: c.target, data: c.data }))));

  // returns [(true, uint 5), (false, "")]
  const tuple0 = encUint(1) + encUint(64) + encUint(32) + encUint(5);
  const tuple1 = encUint(0) + encUint(64) + encUint(0);
  const ret = `0x${encUint(32)}${encUint(2)}${encUint(64)}${encUint(64 + tuple0.length / 2)}${tuple0}${tuple1}` as Hex;
  assert.deepEqual(decodeAggregate3(ret), [{ success: true, data: `0x${encUint(5)}` }, { success: false, data: "0x" }]);
  assert.deepEqual(decodeAggregate3(ret), ref.decodeAggregate3(ret, 2));
  assert.equal(encAddress("0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD"), "000000000000000000000000abcdefabcdefabcdefabcdefabcdefabcdefabcd");
});

test("Minted decodes its kind (0 public, 1 BMAP, 2 founder)", () => {
  const C = "0x00000000000000000000000000000000000000c0";
  const log = (kind: number) => ({
    address: C as Hex, topics: [TOPIC.Minted, `0x${encUint(7)}`, `0x${"ab".repeat(32)}`] as Hex[],
    data: `0x${"cd".repeat(32)}${encUint(5)}${encUint(kind)}` as Hex,
    blockNumber: 1, blockHash: "0x01" as Hex, transactionHash: "0x02" as Hex, transactionIndex: 0, logIndex: 0,
  });
  assert.deepEqual([0, 1, 2].map((k) => decodeLog(log(k), 0, C, "0x0")?.mintKind), ["public", "bmap", "founder"]);
  const e = decodeLog(log(2), 0, C, "0x0")!;
  assert.equal(e.id, 7);
  assert.equal(e.amount, 5n);
  assert.equal(e.key1, `0x${"cd".repeat(32)}`);
  assert.throws(() => decodeLog(log(3), 0, C, "0x0"));
});

test("rarity: the rarest combination ranks first, ties by id", () => {
  const art = (type: "ginger" | "alien", head: string | null) =>
    ({ type, bg: 0, traits: { head, eyes: null, mouth: null, neck: null, mark: null, coat: null } });
  const ranks = rarityRanks([
    { id: 0, art: art("ginger", null) },
    { id: 1, art: art("ginger", null) },
    { id: 2, art: art("alien", "crown") },
    { id: 3, art: art("ginger", "crown") },
    { id: 4, art: art("ginger", null) },
  ]);
  assert.deepEqual(ranks, [3, 4, 1, 2, 5]);
});

// ───────── model ─────────

let logIndex = 0;
const ev = (block: number, tx: string, kind: IndexedEvent["kind"], f: Partial<IndexedEvent> = {}): IndexedEvent => ({
  block, logIndex: logIndex++, txIndex: 0, tx: tx as Hex, at: 1000 + block * 12, kind,
  id: null, amount: null, addr: null, key1: null, key2: null, mintKind: null, ...f,
});
const k = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;
const A = "0x00000000000000000000000000000000000000aa" as Hex;

test("model: Moved is absorbed by Listed/Sold of the same tx, otherwise transfer or unlist", () => {
  const m = new Model();
  m.apply([
    ev(1, "0x01", "Minted", { id: 0, key1: k(1), amount: 5n, key2: k(99), mintKind: "public" }),
    ev(2, "0x02", "Moved", { id: 0, key1: k(1), key2: k(2) }),
    ev(2, "0x02", "Listed", { id: 0, amount: 100n, addr: A }),
    ev(3, "0x03", "BidPlaced", { id: 0, amount: 50n, addr: A, key1: k(7) }),
    ev(4, "0x04", "Moved", { id: 0, key1: k(2), key2: k(3) }),      // transfer while listed: unlist
    ev(5, "0x05", "Moved", { id: 0, key1: k(3), key2: k(4) }),      // plain transfer
    ev(6, "0x06", "Moved", { id: 0, key1: k(4), key2: k(7) }),      // acceptBid: moved to the bid key ...
    ev(6, "0x06", "Sold", { id: 0, amount: 50n, key1: k(7) }),      // ... and sold to the bidder
  ]);
  const kinds = m.activity.map((a) => a.kind);
  assert.deepEqual(kinds, ["mint", "list", "bid", "unlist", "transfer", "sale"]);
  const cat = m.cats[0]!;
  assert.equal(cat.key, k(7));
  assert.equal(cat.bid, null);
  assert.equal(cat.listing, null);
  assert.equal(m.activity[5]!.actor, A);
  assert.equal(m.volume, 50n);
});

test("model: a bid whose key was used by the piece is dead", () => {
  const m = new Model();
  m.apply([
    ev(1, "0x11", "Minted", { id: 0, key1: k(1), amount: 0n, key2: k(99), mintKind: "bmap" }),
    ev(2, "0x12", "BidPlaced", { id: 0, amount: 50n, addr: A, key1: k(2) }),
    ev(3, "0x13", "Moved", { id: 0, key1: k(1), key2: k(2) }),
  ]);
  assert.equal(Model.liveBid(m.cats[0]!), null);
});

test("activity pages never split a block", () => {
  const m = new Model();
  const events: IndexedEvent[] = [ev(1, "0x20", "Minted", { id: 0, key1: k(1), amount: 0n, key2: k(99), mintKind: "bmap" })];
  // 60 bids in block 10, 10 in block 11
  for (let i = 0; i < 70; i++) events.push(ev(i < 60 ? 10 : 11, `0x3${i}`, "BidPlaced", { id: 0, amount: BigInt(i + 1), addr: A, key1: k(1000 + i) }));
  m.apply(events);
  const state = { bidLock: 3600 } as ChainState;
  const s = new Snapshot(m, { ...state, maxPrice: 0n, pacePrice: 0n, vaultBalance: 0n, vaultSpendable: 0n, renderer: "0x00" as Hex } as ChainState, 11, 2000);
  const p1 = (s.activityDoc() as { items: Array<{ block: number }> }).items;
  assert.equal(p1.length, 70);                           // 10 of block 11, then all 60 of block 10
  const p2 = (s.activityDoc(10) as { items: Array<{ block: number }> }).items;
  assert.deepEqual(p2.map((a) => a.block), [1]);
  const p3 = (s.activityDoc(11) as { items: Array<{ block: number }> }).items;
  assert.equal(p3.length, 60);                           // the 50-item page is extended to the end of block 10
  assert.ok(p3.length > PAGE_SIZE && p3.every((a) => a.block === 10));
});

test("punk floor: only offers open to anyone count, cheapest first, lowest number on a tie", () => {
  const seller = `0x${"ab".repeat(20)}` as Hex;
  const offer = (forSale: boolean, punk: number, price: bigint, onlyTo = "0x" + "00".repeat(20)): Hex =>
    `0x${encUint(forSale ? 1 : 0)}${encUint(punk)}${encAddress(seller)}${encUint(price)}${encAddress(onlyTo)}`;
  assert.equal(decodeOffer(7, offer(false, 7, 0n)), null);
  assert.equal(decodeOffer(7, offer(true, 7, 5n, "0x" + "11".repeat(20))), null);
  assert.deepEqual(decodeOffer(7, offer(true, 7, 5n)), { punk: 7, price: 5n, seller });
  assert.throws(() => decodeOffer(7, "0x00"));
  const offers = [{ punk: 9, price: 30n, seller }, { punk: 4, price: 20n, seller }, { punk: 2, price: 20n, seller }, { punk: 1, price: 40n, seller }];
  assert.deepEqual(cheapest(offers, 3).map((o) => o.punk), [2, 4, 9]);
  // a punk is named by topics[1] (PunkOffered, PunkBought...) or by the first data word (PunkTransfer)
  const t = (n: number | bigint): Hex => `0x${encUint(n)}`;
  assert.deepEqual(punksNamed([
    { topics: [t(1n << 200n), t(7194), t(1n << 150n)], data: t(10n ** 18n) },
    { topics: [t(1n << 201n), t(1n << 150n), t(1n << 151n)], data: t(42) },
    { topics: [t(1n << 202n)], data: "0x" },
  ]), [42, 7194]);
});
