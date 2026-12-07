// End to end against a local anvil: deploys Collection and its fixtures (port of the first page's test helpers
// deployAll), then plays every flow through the public API of @pq/core, as the web app will:
// reads through createMulticallReader, actions through signAction / prepare*, transactions sent by
// unlocked anvil accounts. Ports the relevant checks of the first page's end-to-end tests.

import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertReceivable, buildAcceptAction, buildCancelAction, buildGiveAction, buildListAction, bytesToHex, calldata, canWithdrawBid, CHAINS, claimableBmapIds,
  col, confirmOwnership, createJournal, createMulticallReader, digits, exportJournal, fingerprint, founderContext, founderKey, fullScan, importJournal,
  keyTagOf, makeConfig, matchKeyTags, MemoryStorage, mintContext, mintedIdFromLogs, ownershipHints, pieceContext, prepareBid, prepareBuy,
  prepareClaimBmap, prepareFounderClaim, prepareMint, prepareWithdraw, prepareWithdrawBid, priceAt, punkStatus, readAll, readLive, readPendingWithdrawal,
  readPunkOffers, receiveCode, resendPrepare, secretKey, Session, sign, signAction, TOPICS, txs, word, wordInt, generatePhrase, masterSeed,
  type BatchReader, type CoreConfig, type CoreError, type Hex, type Journal, type Prepare, type SignConfirmation, type TxRequest,
} from "../src/index.ts";
import { deployAll, ETH, PUNKS, startAnvil, type Chain } from "./helpers/anvil.ts";

const rnd32 = (): Hex => bytesToHex(new Uint8Array(randomBytes(32)));

let chain: Chain;
let accounts: string[];
let deployer: string, aliceWallet: string, buyer: string, bidder: string, payee: string, bmapHolder: string, relayer: string, punkSeller: string;
let cfg: CoreConfig;
let reader: BatchReader;
let walletReader: BatchReader;
let d: Awaited<ReturnType<typeof deployAll>>;
const phrases = { alice: generatePhrase(), bob: generatePhrase(), carol: generatePhrase(), dave: generatePhrase(), founder: generatePhrase() };
const S = {} as Record<keyof typeof phrases, Session>;
const journals = {} as Record<keyof typeof phrases, Journal>;
const FOUNDER_SLOTS = 5;

/** approves every confirmation and records what it was shown */
const shown: SignConfirmation[] = [];
const approve = async (c: SignConfirmation) => {
  shown.push(c);
  return true;
};

const send = (from: string, tx: TxRequest) => chain.send({ from, to: tx.to, data: tx.data, value: tx.value });
const sign1 = (who: keyof typeof phrases, id: number, prepare: Prepare, extra: { walletReader?: BatchReader | null; confirm?: (c: SignConfirmation) => Promise<boolean> } = {}) =>
  signAction({ session: S[who], journal: journals[who], reader, walletReader: extra.walletReader ?? walletReader, id, prepare, confirm: extra.confirm ?? approve });
const keyOf = async (id: number) => word((await readAll(reader, [col(cfg, "keyOf", [BigInt(id)])]))[0]!, 0);
const uint = async (fn: string, args: unknown[] = []) => wordInt((await readAll(reader, [col(cfg, fn, args)]))[0]!, 0);
const listing = async (id: number) => (await readAll(reader, [col(cfg, "listings", [BigInt(id)])]))[0]!;
const errCode = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as CoreError).code ?? (e as Error).message;
  }
};
const signed = (r: Awaited<ReturnType<typeof signAction>>) => {
  if (r.status !== "signed") throw new Error("not signed");
  return r;
};

beforeAll(async () => {
  chain = await startAnvil(18545 + Math.floor(Math.random() * 1000));
  accounts = ((await chain.rpc("eth_accounts", [])) as string[]).map((a) => a.toLowerCase());
  [deployer, aliceWallet, buyer, bidder, payee, bmapHolder, relayer, punkSeller] = accounts as [string, string, string, string, string, string, string, string];
  d = await deployAll(chain, { deployer, founderKeysFor: (where) => Array.from({ length: FOUNDER_SLOTS }, (_, slot) => founderKey(masterSeed(phrases.founder), where, slot)) });
  cfg = makeConfig({ chainId: d.chainId, collection: d.collection, vault: d.vault, bmap: d.bmap });
  reader = createMulticallReader({ request: chain.request, chainId: d.chainId });
  // the "wallet" reads without Multicall3, through plain eth_calls: both read paths are exercised
  walletReader = createMulticallReader({ request: chain.request, chainId: d.chainId, multicall: null });
  for (const k of Object.keys(phrases) as (keyof typeof phrases)[]) {
    journals[k] = createJournal(new MemoryStorage());
    // alice's phrase was "born" on her device; the others are typed in
    S[k] = Session.open(phrases[k], cfg, { journal: journals[k], createdHere: k === "alice" });
  }
}, 600_000);

afterAll(() => chain?.stop());

describe("deployment and reference", () => {
  it("contract at the predicted address, founder root", async () => {
    expect(d.collection).toBe(d.predicted);
    expect(word((await readAll(reader, [col(cfg, "founderRoot")]))[0]!, 0)).toBe(d.tree.root);
  });
  it("TS signer equals the Signer reference contract of test/Collection.t.sol", async () => {
    const { encodeFunctionData, decodeFunctionResult, parseAbi } = await import("viem");
    const abi = parseAbi([
      "function sk(bytes32,bytes32,uint256,uint256) pure returns (bytes32)",
      "function key(bytes32,bytes32,uint256) pure returns (bytes32)",
      "function digits(bytes32) pure returns (uint256[67])",
      "function sign(bytes32,bytes32,uint256,bytes32) pure returns (bytes32[67])",
    ]);
    const where = { chainId: d.chainId, collection: d.collection };
    const cases: [Hex, Hex, bigint, Hex][] = [
      [rnd32(), pieceContext(where, 0), 0n, `0x${"00".repeat(32)}`],
      [rnd32(), pieceContext(where, 9999), 7n, `0x${"ff".repeat(32)}`],
      [rnd32(), mintContext(where, aliceWallet), 3n, rnd32()],
      [rnd32(), rnd32(), 1n << 200n, rnd32()],
    ];
    for (const [seed, ctx, n, m] of cases) {
      for (const i of [0, 1, 63, 64, 66]) {
        const r = await chain.call(d.harness, encodeFunctionData({ abi, functionName: "sk", args: [seed, ctx, n, BigInt(i)] }));
        expect(r).toBe(secretKey(seed, ctx, n, i));
      }
      expect(await chain.call(d.harness, encodeFunctionData({ abi, functionName: "key", args: [seed, ctx, n] }))).toBe(fingerprint(seed, ctx, n));
      const dg = decodeFunctionResult({ abi, functionName: "digits", data: await chain.call(d.harness, encodeFunctionData({ abi, functionName: "digits", args: [m] })) });
      expect(dg.map(Number)).toEqual(digits(m));
      const sg = decodeFunctionResult({ abi, functionName: "sign", data: await chain.call(d.harness, encodeFunctionData({ abi, functionName: "sign", args: [seed, ctx, n, m] })) });
      expect([...sg]).toEqual(sign(seed, ctx, n, m));
      expect(sg).toHaveLength(CHAINS);
    }
  });
  it("contexts equal the contract views", async () => {
    const where = { chainId: d.chainId, collection: d.collection };
    const [m, f, r] = await readAll(reader, [col(cfg, "mintContext", [aliceWallet]), col(cfg, "founderContext", [3n]), col(cfg, "receivingContext", [4242n])]);
    expect(m).toBe(mintContext(where, aliceWallet));
    expect(f).toBe(founderContext(where, 3));
    expect(r).toBe(pieceContext(where, 4242));
  });
  it("a configuration that does not match the contract is refused before anything is derived for it", async () => {
    const wrong = Session.open(phrases.alice, makeConfig({ chainId: 1, collection: d.collection }));
    const wrongReader = createMulticallReader({ request: chain.request, chainId: d.chainId });
    expect(await errCode(wrong.nextPieceKey(wrongReader, 0))).toBe("CONTEXT_MISMATCH");
    expect(await errCode(createMulticallReader({ request: chain.request, chainId: 1n })([col(cfg, "totalSupply")]))).toBe("WRONG_CHAIN");
  });
});

describe("mint", () => {
  it("price() equals priceAt over time", async () => {
    for (const step of [0, 1, 299, 300, 601, 1800, 7200]) {
      if (step) {
        await chain.rpc("evm_increaseTime", [step]);
        await chain.rpc("evm_mine", []);
      }
      const live = await readLive(reader, cfg);
      expect(live.price).toBe(priceAt(await uint("publicMinted"), await uint("publicSupply"), await uint("mintStart"), live.now));
    }
  });
  it("mints with key 0 then key 1 of alice's mint context, value = price + 5%", async () => {
    const m0 = await prepareMint(S.alice, reader, { account: aliceWallet });
    expect(m0.key.n).toBe(0);
    expect(m0.tx.value).toBe((m0.price * 105n) / 100n);
    const r0 = await send(aliceWallet, m0.tx);
    const id0 = mintedIdFromLogs(cfg, r0.logs);
    expect(id0).toBe(0);
    expect(await keyOf(0)).toBe(m0.key.fingerprint);
    expect((await readPendingWithdrawal(reader, cfg, aliceWallet))).toBe(0n); // excess refunded in the same tx
    const m1 = await prepareMint(S.alice, reader, { account: aliceWallet });
    expect(m1.key.n).toBe(1);
    expect(mintedIdFromLogs(cfg, (await send(aliceWallet, m1.tx)).logs)).toBe(1);
    const [p0, p1] = await S.alice.readPieces(reader, [0, 1]);
    expect(p0!.own).toEqual({ n: 0, fingerprint: m0.key.fingerprint });
    expect(p1!.own?.n).toBe(1);
    expect(p0!.ctx).toBe(mintContext(S.alice.where, aliceWallet));
    expect((await S.bob.readPiece(reader, 0))!.own).toBeNull();
    // the same mint key is refused in its context, but is free for another minter's context
    expect(await chain.revertReason({ from: aliceWallet, to: cfg.collection, data: calldata.mint(m0.key.fingerprint), value: 2n * ETH })).toMatch(/key/);
    expect(await chain.revertReason({ from: buyer, to: cfg.collection, data: calldata.mint(m0.key.fingerprint), value: 2n * ETH })).toBeNull();
  });
});

describe("signed actions", () => {
  it("give with a receiving code", async () => {
    const bobKey = await S.bob.nextPieceKey(reader, 0);
    const code = receiveCode({ chainId: cfg.chainId, collection: cfg.collection, id: 0, key: bobKey.fingerprint });
    // a code for another piece is refused before signing
    expect(await errCode(sign1("alice", 1, (piece) => buildGiveAction(S.alice, reader, piece, code)))).toBe("CODE_WRONG_PIECE");
    // a cancelled confirmation signs nothing
    const before = journals.alice.entries().length;
    const cancelled = await sign1("alice", 0, (piece) => buildGiveAction(S.alice, reader, piece, code), { confirm: async () => false });
    expect(cancelled.status).toBe("cancelled");
    expect(journals.alice.entries().length).toBe(before);
    shown.length = 0;
    const r = signed(await sign1("alice", 0, (piece) => buildGiveAction(S.alice, reader, piece, code)));
    expect(shown[0]!.fresh).toBe(false); // alice's phrase was born on this device
    expect(shown[0]!.action.kind).toBe("transfer");
    expect(r.resent).toBe(false);
    // a relayer cannot divert the piece with the signature
    const evil = fingerprint(rnd32(), pieceContext(S.alice.where, 0), 0);
    expect(await chain.revertReason({ from: relayer, to: cfg.collection, data: calldata.transfer(0, evil, r.signature) })).toMatch(/signature/);
    await send(relayer, r.tx);
    expect(await keyOf(0)).toBe(bobKey.fingerprint);
    expect(await chain.revertReason({ from: relayer, ...r.tx })).not.toBeNull(); // replay fails
    expect((await S.bob.readPiece(reader, 0))!.own?.n).toBe(0);
    expect(await errCode(sign1("alice", 0, (piece) => buildCancelAction(S.alice, reader, piece)))).toBe("NOT_OWNER");
  });

  it("list, journal re-send, refusal of a second different signature with the same key", async () => {
    shown.length = 0;
    const listed = signed(await sign1("bob", 0, (piece) => buildListAction(S.bob, reader, piece, { price: 3n * ETH, payee })));
    expect(shown[0]!.fresh).toBe(true); // typed-in phrase: the warning is required
    expect(listed.action.kind).toBe("list");
    // not sent yet: the same key must refuse any other action...
    expect(await errCode(sign1("bob", 0, (piece) => buildCancelAction(S.bob, reader, piece)))).toBe("KEY_ALREADY_SIGNED");
    expect(await errCode(sign1("bob", 0, (piece) => buildListAction(S.bob, reader, piece, { price: 2n * ETH, payee })))).toBe("KEY_ALREADY_SIGNED");
    // ...and re-sending gives the very same transaction, with no confirmation
    shown.length = 0;
    const again = signed(await sign1("bob", 0, resendPrepare(cfg)));
    expect(shown).toHaveLength(0);
    expect(again.resent).toBe(true);
    expect(again.tx).toEqual(listed.tx);
    // the journal moves to another device with its refusal
    const other = createJournal(new MemoryStorage());
    importJournal(other, JSON.stringify(exportJournal(journals.bob)));
    expect(await errCode(signAction({ session: S.bob, journal: other, reader, id: 0, prepare: (piece) => buildCancelAction(S.bob, reader, piece), confirm: approve }))).toBe("KEY_ALREADY_SIGNED");
    await send(relayer, again.tx);
    const l = await listing(0);
    expect(word(l, 0)).toBe(`0x${"0".repeat(24)}${payee.slice(2)}`);
    expect(wordInt(l, 1)).toBe(3n * ETH);
    const p = (await S.bob.readPiece(reader, 0))!;
    expect(p.own?.n).toBe(1); // moved to bob's next key, skipping the current one
    expect(p.listing).toEqual({ payee, price: 3n * ETH });
    // once executed, the old pending action no longer matches the piece
    expect(await errCode(sign1("bob", 0, resendPrepare(cfg)))).toBe("ACTION_STALE");
  });

  it("unlist (transfer to own next key)", async () => {
    const r = signed(await sign1("bob", 0, (piece) => buildCancelAction(S.bob, reader, piece)));
    await send(relayer, r.tx);
    expect(wordInt(await listing(0), 1)).toBe(0n);
    expect((await S.bob.readPiece(reader, 0))!.own?.n).toBe(2);
    expect(await errCode(prepareBuy(S.carol, reader, 0))).toBe("NOT_LISTED");
  });

  it("list then buy, withdraw the proceeds", async () => {
    await send(relayer, signed(await sign1("bob", 0, (piece) => buildListAction(S.bob, reader, piece, { price: 3n * ETH, payee }))).tx);
    const b = await prepareBuy(S.carol, reader, 0);
    expect(b.price).toBe(3n * ETH);
    expect(b.tx.value).toBe(3n * ETH);
    expect(await chain.revertReason({ from: buyer, to: b.tx.to, data: b.tx.data, value: 2n * ETH })).toMatch(/price/);
    await send(buyer, b.tx);
    expect(await keyOf(0)).toBe(b.key);
    expect(await readPendingWithdrawal(reader, cfg, payee)).toBe(3n * ETH);
    const before = await chain.balance(payee);
    await send(payee, prepareWithdraw(cfg));
    expect(await readPendingWithdrawal(reader, cfg, payee)).toBe(0n);
    expect((await chain.balance(payee)) - before > (299n * ETH) / 100n).toBe(true);
    expect((await S.carol.readPiece(reader, 0))!.own?.n).toBe(0);
    expect((await S.bob.readPiece(reader, 0))!.own).toBeNull();
  });

  it("a destination key already used is refused before signing", async () => {
    // bob's retired key 0 of piece 0 can never receive it again
    const retired = fingerprint(S.bob.seed, pieceContext(S.bob.where, 0), 0);
    expect(await errCode(assertReceivable(reader, cfg, 0, retired))).toBe("USED_KEY");
    const code = receiveCode({ chainId: cfg.chainId, collection: cfg.collection, id: 0, key: retired });
    const before = journals.carol.entries().length;
    expect(await errCode(sign1("carol", 0, (piece) => buildGiveAction(S.carol, reader, piece, code)))).toBe("USED_KEY");
    expect(journals.carol.entries().length).toBe(before);
    expect(await errCode(assertReceivable(reader, cfg, 0, await keyOf(0)))).toBe("CURRENT_KEY");
    expect(await errCode(assertReceivable(reader, cfg, 0, `0x${"00".repeat(32)}`))).toBe("ZERO_KEY");
  });

  it("the wallet cross-check refuses when node and wallet disagree", async () => {
    const lying: BatchReader = async (calls) => {
      const res = await walletReader(calls);
      // the wallet reports a different signing context
      return res.map((r, i) => (calls[i]!.data.startsWith(col(cfg, "signingContext", [0n]).data.slice(0, 10)) ? rnd32() : r));
    };
    const before = journals.carol.entries().length;
    expect(await errCode(sign1("carol", 0, (piece) => buildCancelAction(S.carol, reader, piece), { walletReader: lying }))).toBe("CROSS_CHECK_MISMATCH");
    const broken: BatchReader = async (calls) => calls.map(() => null);
    expect(await errCode(sign1("carol", 0, (piece) => buildCancelAction(S.carol, reader, piece), { walletReader: broken }))).toBe("CROSS_CHECK_FAILED");
    expect(journals.carol.entries().length).toBe(before);
  });

  it("bid, too-low bid, locked withdrawal, accept falls back when the bid is gone", async () => {
    const bid = await prepareBid(S.dave, reader, 0, 2n * ETH);
    await send(bidder, bid.tx);
    const p = (await S.carol.readPiece(reader, 0))!;
    expect(p.bid).toMatchObject({ bidder, amount: 2n * ETH, key: bid.key, acceptable: true });
    expect(await errCode(prepareBid(S.alice, reader, 0, (205n * ETH) / 100n))).toBe("BID_TOO_LOW");
    const live = await readLive(reader, cfg);
    expect(canWithdrawBid(p.bid, bidder, live.now)).toBe(false);
    expect(await chain.revertReason({ from: bidder, ...prepareWithdrawBid(cfg, 0) })).toMatch(/locked/);
    const accept = signed(await sign1("carol", 0, (piece) => buildAcceptAction(S.carol, reader, piece, { minPrice: 2n * ETH, payee, now: live.now })));
    expect(accept.action.text).not.toMatch(/more than an hour/);
    await chain.rpc("evm_increaseTime", [3601]);
    await chain.rpc("evm_mine", []);
    expect(canWithdrawBid(p.bid, bidder, (await readLive(reader, cfg)).now)).toBe(true);
    await send(bidder, prepareWithdrawBid(cfg, 0));
    await send(relayer, accept.tx);
    expect(await keyOf(0)).toBe(fingerprint(S.carol.seed, pieceContext(S.carol.where, 0), 1));
    expect(await readPendingWithdrawal(reader, cfg, payee)).toBe(0n);
    expect(await readPendingWithdrawal(reader, cfg, bidder)).toBe(2n * ETH);
    expect((await S.carol.readPiece(reader, 0))!.own?.n).toBe(1);
  });

  it("accept bid: sale, then the buyer's key signs", async () => {
    const bid = await prepareBid(S.dave, reader, 0, 2n * ETH);
    await send(bidder, bid.tx);
    const now = (await readLive(reader, cfg)).now;
    expect(await errCode(sign1("carol", 0, (piece) => buildAcceptAction(S.carol, reader, piece, { minPrice: 3n * ETH, payee, now })))).toBe("BID_BELOW_MIN");
    const r = signed(await sign1("carol", 0, (piece) => buildAcceptAction(S.carol, reader, piece, { minPrice: 2n * ETH, payee, now })));
    await send(relayer, r.tx);
    expect(await keyOf(0)).toBe(bid.key);
    expect(await readPendingWithdrawal(reader, cfg, payee)).toBe(2n * ETH);
    expect((await S.dave.readPiece(reader, 0))!.own?.n).toBe(0);
    const back = await S.alice.nextPieceKey(reader, 0);
    const code = receiveCode({ chainId: cfg.chainId, collection: cfg.collection, id: 0, key: back.fingerprint });
    await send(relayer, signed(await sign1("dave", 0, (piece) => buildGiveAction(S.dave, reader, piece, code))).tx);
    expect(await keyOf(0)).toBe(back.fingerprint);
  });
});

describe("free claims", () => {
  it("BMAP claim", async () => {
    await chain.send({ from: deployer, to: d.bmap, data: (await import("viem")).encodeFunctionData({ abi: (await import("viem")).parseAbi(["function set(uint256,address)"]), functionName: "set", args: [7n, bmapHolder as Hex] }) });
    expect(await claimableBmapIds(reader, cfg, bmapHolder, 20)).toEqual([7]);
    expect(await claimableBmapIds(reader, cfg, buyer, 20)).toEqual([]);
    const c = await prepareClaimBmap(S.bob, reader, { account: bmapHolder, bmapId: 7 });
    const id = mintedIdFromLogs(cfg, (await send(bmapHolder, c.tx)).logs)!;
    expect(await keyOf(id)).toBe(c.key.fingerprint);
    expect(await uint("bmapMinted")).toBe(1n);
    expect(await claimableBmapIds(reader, cfg, bmapHolder, 20)).toEqual([]);
    expect(await chain.revertReason({ from: bmapHolder, ...txs.claimBmap(cfg.collection, 7, rnd32()) })).toMatch(/claimed/);
    expect((await S.bob.readPiece(reader, id))!.own?.n).toBe(0);
  });

  it("founder claim, relayed, then the founder key signs", async () => {
    expect(await errCode(prepareFounderClaim(S.founder, reader, { slot: 1, proof: d.tree.proof(0) }))).toBe("REVERT");
    expect(await errCode(prepareFounderClaim(S.alice, reader, { slot: 1, proof: d.tree.proof(1) }))).toBe("REVERT");
    const c = await prepareFounderClaim(S.founder, reader, { slot: 3, proof: d.tree.proof(3) });
    const id = mintedIdFromLogs(cfg, (await send(relayer, c.tx)).logs)!;
    expect(await keyOf(id)).toBe(d.founderKeys[3]);
    const p = (await S.founder.readPiece(reader, id))!;
    expect(p.ctx).toBe(founderContext(S.founder.where, 3));
    expect(p.own?.n).toBe(0);
    expect(await errCode(prepareFounderClaim(S.founder, reader, { slot: 3, proof: d.tree.proof(3) }))).toBe("REVERT");
    await send(relayer, signed(await sign1("founder", id, (piece) => buildCancelAction(S.founder, reader, piece))).tx);
    expect((await S.founder.readPiece(reader, id))!.own).toEqual({ n: 0, fingerprint: fingerprint(S.founder.seed, pieceContext(S.founder.where, id), 0) });
    founderId = id;
  });
});
let founderId = -1;

describe("ownership discovery", () => {
  it("key tags (indexer path) and the full on-chain scan agree with direct reads", async () => {
    // a few more pieces so that every case exists: unmoved mints, moved pieces at index > 0, founder
    for (let k = 0; k < 3; k++) await send(aliceWallet, (await prepareMint(S.alice, reader, { account: aliceWallet })).tx);
    const total = Number(await uint("totalSupply"));
    const ids = Array.from({ length: total }, (_, i) => i);
    const keys = (await readAll(reader, ids.map((id) => col(cfg, "keyOf", [BigInt(id)])))).map((k) => word(k, 0));
    const cats = ids.map((id) => ({ id, keyTag: keyTagOf(keys[id]!) }));
    const accountsFor: Record<string, string[]> = { alice: [aliceWallet], bob: [bmapHolder], carol: [], dave: [], founder: [] };
    for (const who of Object.keys(phrases) as (keyof typeof phrases)[]) {
      const truth = (await S[who].readPieces(reader, ids)).filter((p) => p?.own).map((p) => p!.id);
      if (who !== "carol" && who !== "dave") expect(truth.length, who).toBeGreaterThan(0);
      const candidates = await matchKeyTags({ session: S[who], cats, mintAccounts: accountsFor[who], founderSlots: who === "founder" ? [0, 1, 2, 3, 4] : [], pieceDepth: 3 });
      const owned = await confirmOwnership(reader, cfg, candidates);
      expect(owned.map((o) => o.id), who).toEqual(truth);
      // hints settle ownership without walking the chain
      const hinted = await S[who].readPieces(reader, owned.map((o) => o.id), undefined, ownershipHints(owned));
      expect(hinted.every((p) => p?.own)).toBe(true);
      expect(await fullScan({ session: S[who], reader, chunk: 3, followBatch: 5 }), who).toEqual(truth);
    }
    expect((await fullScan({ session: S.founder, reader })).includes(founderId)).toBe(true);
    // a wrong tag list finds nothing to confirm
    const fake = await matchKeyTags({ session: S.alice, cats: ids.map((id) => ({ id, keyTag: keyTagOf(rnd32()) })), mintAccounts: [aliceWallet] });
    expect(await confirmOwnership(reader, cfg, fake)).toEqual([]);
    const ac = new AbortController();
    ac.abort();
    expect(await errCode(fullScan({ session: S.alice, reader, signal: ac.signal }))).toBe("ABORTED");
  });
});

describe("vault", () => {
  it("live figures, punk offer status, vault buy", async () => {
    // the mints of this run happened at a decayed price: fund the vault directly, it vests in an hour
    await chain.send({ from: deployer, to: d.vault, value: 3n * ETH });
    await chain.rpc("evm_increaseTime", [3600]);
    await chain.rpc("evm_mine", []);
    const live = await readLive(reader, cfg);
    expect(live.vaultBalance).toBe(await chain.balance(d.vault));
    expect(live.vaultSpendable).toBe(live.vaultBalance);
    expect(live.vaultPunks).toBe(0);
    const { encodeFunctionData, parseAbi } = await import("viem");
    const punksAdmin = parseAbi(["function give(uint256,address)", "function offerPunkForSale(uint256,uint256)", "function offerPunkForSaleToAddress(uint256,uint256,address)"]);
    await chain.send({ from: deployer, to: PUNKS, data: encodeFunctionData({ abi: punksAdmin, functionName: "give", args: [1234n, punkSeller as Hex] }) });
    await chain.send({ from: punkSeller, to: PUNKS, data: encodeFunctionData({ abi: punksAdmin, functionName: "offerPunkForSaleToAddress", args: [1234n, ETH, d.vault as Hex] }) });
    expect(punkStatus((await readPunkOffers(reader, cfg, [1234]))[0]!, live.vaultSpendable, d.vault).status).toBe("private-sale");
    await chain.send({ from: punkSeller, to: PUNKS, data: encodeFunctionData({ abi: punksAdmin, functionName: "offerPunkForSale", args: [1234n, live.vaultSpendable] }) });
    const tooDear = punkStatus((await readPunkOffers(reader, cfg, [1234]))[0]!, live.vaultSpendable, d.vault);
    expect(tooDear).toEqual({ status: "unaffordable", missing: 10n ** 17n });
    expect(await chain.revertReason({ from: relayer, ...txs.vaultBuy(d.vault, 1234, live.vaultSpendable) })).toMatch(/not enough/);
    const price = live.vaultSpendable / 2n;
    await chain.send({ from: punkSeller, to: PUNKS, data: encodeFunctionData({ abi: punksAdmin, functionName: "offerPunkForSale", args: [1234n, price] }) });
    const offer = (await readPunkOffers(reader, cfg, [1234]))[0]!;
    expect(punkStatus(offer, live.vaultSpendable, d.vault).status).toBe("buyable");
    expect(await chain.revertReason({ from: relayer, ...txs.vaultBuy(d.vault, 1234, price - 1n) })).toMatch(/price moved/);
    const before = await chain.balance(relayer);
    const receipt = await send(relayer, txs.vaultBuy(d.vault, 1234, offer.price));
    expect(receipt.logs.some((l) => l.topics[0] === TOPICS.punkBought)).toBe(true);
    expect(punkStatus((await readPunkOffers(reader, cfg, [1234]))[0]!, 0n, d.vault).status).toBe("owned-by-vault");
    const gain = (await chain.balance(relayer)) - before;
    expect(gain > (9n * ETH) / 100n && gain < ETH / 10n).toBe(true);
    expect((await readLive(reader, cfg)).vaultPunks).toBe(1);
  });
});

