// WOTS port: known vectors, and cross-checks that every output equals test/reference/wots.js (the audited
// reference) for many random inputs.

import { createHash, randomBytes, randomInt } from "node:crypto";
import { keccak256 as viemKeccak } from "viem";
import { describe, expect, it } from "vitest";
// the reference implementation (plain JS, imported read-only)
import * as W from "./reference/wots.js";
import {
  bytesToHex, checksumAddress, CHAINS, CoreError, digits, entropyToPhrase, fingerprint, findOwnedKey, findOwnedKeys, founderContext, founderKey,
  founderLeaf, founderTree, generatePhrase, isValidPhrase, keccak256, keccakHex, masterSeed, merkleProof, merkleRoot, merkleVerify,
  messageAcceptBid, messageList, messageTransfer, mintContext, nextKeyIndex, normalizeAddress, parseReceiveCode, phraseToEntropy, pieceContext,
  pickVerifyPositions, checkVerifyWords, receivableProblem, receiveCode, recover, secretKey, seedTag, sha256, sign, utf8, verify, wordlist,
  type Hex,
} from "../src/index.ts";

const rnd32 = (): Hex => bytesToHex(new Uint8Array(randomBytes(32)));
const rndAddr = (): string => bytesToHex(new Uint8Array(randomBytes(20)));
const code = (f: () => unknown): string | null => {
  try {
    f();
    return null;
  } catch (e) {
    return (e as CoreError).code;
  }
};

describe("hashes", () => {
  it("keccak256 known vectors", () => {
    expect(keccakHex(new Uint8Array(0))).toBe("0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
    expect(keccakHex(utf8("abc"))).toBe("0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45");
  });
  it("keccak256 equals viem and wots.js on many lengths (block boundaries included)", () => {
    for (const n of [0, 1, 31, 32, 64, 66, 128, 135, 136, 137, 271, 272, 273, 2144, 9999]) {
      for (let k = 0; k < 3; k++) {
        const d = new Uint8Array(randomBytes(n));
        const mine = bytesToHex(keccak256(d));
        expect(mine).toBe(viemKeccak(d));
        expect(mine).toBe(W.bytesToHex(W.keccak256(d)));
      }
    }
  });
  it("sha256 equals node:crypto", () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
      const d = new Uint8Array(randomBytes(n));
      expect(bytesToHex(sha256(d))).toBe("0x" + createHash("sha256").update(d).digest("hex"));
    }
  });
});

describe("phrase", () => {
  it("is the English BIP-39 list", () => {
    expect(bytesToHex(sha256(utf8(wordlist().join("\n") + "\n")))).toBe("0x2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda");
    expect(wordlist()).toEqual(W.wordlist());
  });
  it("BIP-39 vectors", () => {
    expect(entropyToPhrase(new Uint8Array(32))).toBe("abandon ".repeat(23) + "art");
    expect(entropyToPhrase(new Uint8Array(32).fill(255))).toBe("zoo ".repeat(23) + "vote");
  });
  it("same phrases, seeds and tags as wots.js for 200 random entropies", () => {
    for (let i = 0; i < 200; i++) {
      const e = new Uint8Array(randomBytes(32));
      const p = entropyToPhrase(e);
      expect(p).toBe(W.entropyToPhrase(e));
      expect(masterSeed(p)).toBe(W.masterSeed(p));
      expect(seedTag(masterSeed(p))).toBe(W.seedTag(W.masterSeed(p)));
    }
  });
  it("validation: length, unknown word, checksum, case and spaces", () => {
    const p = generatePhrase();
    expect(p.split(" ")).toHaveLength(24);
    expect(entropyToPhrase(phraseToEntropy(p))).toBe(p);
    expect(generatePhrase()).not.toBe(p);
    const words = p.split(" ");
    expect(code(() => phraseToEntropy(words.slice(0, 23).join(" ")))).toBe("BAD_PHRASE_LENGTH");
    expect(() => phraseToEntropy(["xyzzy", ...words.slice(1)].join(" "))).toThrow(expect.objectContaining({ code: "BAD_PHRASE_WORD", detail: { position: 1, word: "xyzzy" } }));
    expect(masterSeed("  " + p.toUpperCase().replace(/ /g, "  \n") + " ")).toBe(masterSeed(p));
    // the last word carries 8 checksum bits: of the other 2047 words in that slot, those that fail
    // must fail exactly like wots.js
    let refused = 0;
    for (const w of wordlist().slice(0, 300)) {
      const q = [...words.slice(0, 23), w].join(" ");
      const ref = (() => { try { W.phraseToEntropy(q); return null; } catch (e) { return (e as { code: string }).code; } })();
      expect(code(() => phraseToEntropy(q))).toBe(ref);
      expect(isValidPhrase(q)).toBe(ref === null);
      if (ref) refused++;
    }
    expect(refused).toBeGreaterThan(250);
  });
  it("injected randomness is used", () => {
    expect(generatePhrase(() => new Uint8Array(32))).toBe("abandon ".repeat(23) + "art");
    expect(code(() => generatePhrase(() => new Uint8Array(16)))).toBe("BAD_ENTROPY");
  });
  it("verification of written words", () => {
    const seq = [250, 3, 3, 10, 26]; // 250 rejected (>= 240), 3 duplicate, 26 -> 2
    let k = 0;
    const pos = pickVerifyPositions(() => new Uint8Array([seq[k++]!]));
    expect(pos).toEqual([2, 3, 10]);
    const p = generatePhrase();
    const w = p.split(" ");
    expect(() => checkVerifyWords(p, pos, pos.map((i) => " " + w[i]!.toUpperCase()))).not.toThrow();
    expect(code(() => checkVerifyWords(p, pos, [w[2]!, "nope", w[10]!]))).toBe("VERIFY_MISMATCH");
  });
});

describe("addresses", () => {
  it("EIP-55", () => {
    expect(checksumAddress("0x31ef8489aad3f94bb08d5659d55137c0ab1614d4")).toBe("0x31eF8489aad3F94bB08D5659d55137c0AB1614d4");
    expect(code(() => normalizeAddress("0x31eF8489aad3F94bB08D5659d55137c0AB1614D4"))).toBe("BAD_ADDRESS");
    expect(normalizeAddress("0x31EF8489AAD3F94BB08D5659D55137C0AB1614D4")).toBe("0x31ef8489aad3f94bb08d5659d55137c0ab1614d4");
    for (let i = 0; i < 50; i++) {
      const a = rndAddr();
      expect(checksumAddress(a)).toBe(W.checksumAddress(a));
    }
  });
});

describe("keys, contexts and signatures equal wots.js", () => {
  const where = { chainId: 31337n, collection: rndAddr() };
  it("contexts", () => {
    for (let i = 0; i < 30; i++) {
      const id = randomInt(0, 10000);
      const a = rndAddr();
      const w = { chainId: BigInt(randomInt(1, 1 << 30)), collection: rndAddr() };
      expect(pieceContext(w, id)).toBe(W.pieceContext(w, id));
      expect(mintContext(w, a)).toBe(W.mintContext(w, a));
      expect(founderContext(w, id % 500)).toBe(W.founderContext(w, id % 500));
    }
    expect(pieceContext({ chainId: 1n, collection: where.collection }, 5)).not.toBe(pieceContext(where, 5));
    expect(code(() => pieceContext(where, 1n << 254n))).toBe("BAD_INT");
  });
  it("secret keys, fingerprints, digits, signatures, recover (40 cases)", () => {
    for (let k = 0; k < 40; k++) {
      const seed = rnd32();
      const ctx = k % 3 === 0 ? pieceContext(where, k) : k % 3 === 1 ? mintContext(where, rndAddr()) : rnd32();
      const n = k < 30 ? k % 7 : randomInt(0, 1 << 30);
      const m = k === 0 ? "0x" + "00".repeat(32) : k === 1 ? "0x" + "ff".repeat(32) : rnd32();
      for (const i of [0, 1, 63, 64, 66]) expect(secretKey(seed, ctx, n, i)).toBe(W.secretKey(seed, ctx, n, i));
      const fp = fingerprint(seed, ctx, n);
      expect(fp).toBe(W.fingerprint(seed, ctx, n));
      expect(digits(m)).toEqual(W.digits(m));
      const sig = sign(seed, ctx, n, m);
      expect(sig).toHaveLength(CHAINS);
      expect(sig).toEqual(W.sign(seed, ctx, n, m));
      expect(recover(m, sig, ctx)).toBe(fp);
      expect(W.recover(m, sig, ctx)).toBe(fp);
      expect(verify(m, sig, ctx, fp)).toBe(true);
      expect(verify(rnd32(), sig, ctx, fp)).toBe(false);
    }
  });
  it("signed messages", () => {
    for (let k = 0; k < 30; k++) {
      const base = { chainId: BigInt(randomInt(1, 100000)), collection: rndAddr(), id: randomInt(0, 10000), currentKey: rnd32() };
      const price = BigInt(randomInt(1, 1 << 30)) * 10n ** 9n;
      const payee = rndAddr();
      const key = rnd32();
      expect(messageTransfer({ ...base, newKey: key })).toBe(W.messageTransfer({ ...base, newKey: key }));
      expect(messageList({ ...base, price, payee, nextKey: key })).toBe(W.messageList({ ...base, price, payee, nextKey: key }));
      expect(messageAcceptBid({ ...base, minPrice: price, payee, nextKey: key })).toBe(W.messageAcceptBid({ ...base, minPrice: price, payee, nextKey: key }));
    }
    const base = { chainId: 1n, collection: rndAddr(), id: 1, currentKey: rnd32(), payee: rndAddr(), nextKey: rnd32() };
    expect(code(() => messageList({ ...base, price: 1n << 96n }))).toBe("BAD_INT");
  });
  it("receiving codes", () => {
    for (let k = 0; k < 30; k++) {
      const p = { ...where, id: randomInt(0, 10000), key: rnd32() };
      const c = receiveCode(p);
      expect(c).toBe(W.receiveCode(p));
      expect(parseReceiveCode(c, where)).toEqual({ id: BigInt(p.id), key: p.key });
      expect(parseReceiveCode("  " + c.toUpperCase() + "\n", where)).toEqual({ id: BigInt(p.id), key: p.key });
    }
    const c = receiveCode({ ...where, id: 7, key: rnd32() });
    expect(code(() => parseReceiveCode(c.replace(/.$/, (x) => (x === "0" ? "1" : "0")), where))).toBe("BAD_CODE_CHECKSUM");
    expect(code(() => parseReceiveCode(c, { chainId: 1n, collection: where.collection }))).toBe("BAD_CODE_CHECKSUM");
    expect(code(() => parseReceiveCode("hello", where))).toBe("BAD_CODE");
  });
  it("founder Merkle tree", () => {
    for (let size = 1; size <= 9; size++) {
      const leaves = Array.from({ length: size }, rnd32);
      const root = merkleRoot(leaves);
      expect(root).toBe(W.merkleRoot(leaves));
      for (let i = 0; i < size; i++) {
        expect(merkleProof(leaves, i)).toEqual(W.merkleProof(leaves, i));
        expect(merkleVerify(leaves[i]!, merkleProof(leaves, i), root)).toBe(true);
        if (size > 1) expect(merkleVerify(rnd32(), merkleProof(leaves, i), root)).toBe(false);
      }
    }
    const seed = rnd32();
    const keys = Array.from({ length: 5 }, (_, s) => founderKey(seed, where, s));
    expect(keys[3]).toBe(W.fingerprint(seed, W.founderContext(where, 3), 0));
    const t = founderTree(keys);
    expect(t.root).toBe(W.founderTree(keys).root);
    expect(founderLeaf(2, keys[2]!)).toBe(W.founderLeaf(2, keys[2]));
    expect(merkleVerify(founderLeaf(2, keys[2]!), t.proof(2), t.root)).toBe(true);
  });
});

describe("key index rule", () => {
  const seed = rnd32();
  const ctx = rnd32();
  it("nextKeyIndex skips taken keys", async () => {
    const taken = new Set([fingerprint(seed, ctx, 0), fingerprint(seed, ctx, 1)]);
    const r = await nextKeyIndex({ seed, ctx, isTaken: (fp) => taken.has(fp) });
    expect(r).toEqual({ n: 2, fingerprint: fingerprint(seed, ctx, 2) });
  });
  it("findOwnedKeys walks used keys and stops at the first unused one", async () => {
    const used = new Set([0, 1, 2].map((n) => fingerprint(seed, ctx, n)));
    const pieces = [
      { id: 1, ctx, currentKey: fingerprint(seed, ctx, 3) }, // held at index 3
      { id: 2, ctx, currentKey: rnd32() }, // someone else's
      { id: 3, ctx, currentKey: fingerprint(seed, ctx, 0) },
    ];
    const asked: number[] = [];
    const res = await findOwnedKeys({ seed, pieces, areUsed: async (asks) => { asked.push(asks.length); return asks.map((a) => used.has(a.fingerprint)); } });
    expect(res[0]).toEqual({ n: 3, fingerprint: fingerprint(seed, ctx, 3) });
    expect(res[1]).toBeNull();
    expect(res[2]).toEqual({ n: 0, fingerprint: fingerprint(seed, ctx, 0) });
    expect(asked).toEqual([2, 2, 2, 1]);
    expect(await findOwnedKey({ seed, ctx, currentKey: fingerprint(seed, ctx, 2), isUsed: (fp) => used.has(fp) })).toEqual({ n: 2, fingerprint: fingerprint(seed, ctx, 2) });
  });
  it("receivableProblem", () => {
    const cur = rnd32();
    expect(receivableProblem({ key: "0x" + "00".repeat(32), currentKey: cur, usedOnChain: false })).toBe("ZERO_KEY");
    expect(receivableProblem({ key: cur, currentKey: cur, usedOnChain: false })).toBe("CURRENT_KEY");
    expect(receivableProblem({ key: rnd32(), currentKey: cur, usedOnChain: true })).toBe("USED_KEY");
    expect(receivableProblem({ key: rnd32(), currentKey: cur, usedOnChain: undefined })).toBe("USED_KEY");
    expect(receivableProblem({ key: rnd32(), currentKey: cur, usedOnChain: false })).toBeNull();
  });
});
