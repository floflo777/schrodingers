// The signing journal: the journal checks of the first page's tests, plus compatibility with
// the old page (same storage keys, same export format, entries readable both ways).

import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as W from "./reference/wots.js";
import {
  bytesToHex, createJournal, exportJournal, fingerprint, importJournal, JOURNAL_FORMAT, MemoryStorage, pieceContext, seedTag, sign, signingStatus, signOnce,
  type CoreError, type Hex,
} from "../src/index.ts";

const rnd32 = (): Hex => bytesToHex(new Uint8Array(randomBytes(32)));
const code = (f: () => unknown): string | null => {
  try {
    f();
    return null;
  } catch (e) {
    return (e as CoreError).code;
  }
};

describe("journal: a key signs one message only", () => {
  const where = { chainId: 31337n, collection: "0x" + "12".repeat(20) };
  const seed = rnd32();
  const ctx = pieceContext(where, 42);
  const mA = rnd32();
  const mB = rnd32();

  it("e2e journal scenario", () => {
    const store = new MemoryStorage();
    const j = createJournal(store);
    expect(j.available).toBe(true);
    expect(code(() => signOnce({ journal: j, seed, ctx, n: 0, message: mA }))).toBe("FRESH_DEVICE");
    expect(j.get(fingerprint(seed, ctx, 0))).toBeNull();
    const first = signOnce({ journal: j, seed, ctx, n: 0, message: mA, acknowledgedFresh: true });
    expect(first.signature).toHaveLength(67);
    expect(first.resent).toBe(false);
    expect(first.signature).toEqual(sign(seed, ctx, 0, mA));
    expect(code(() => signOnce({ journal: j, seed, ctx, n: 0, message: mB, acknowledgedFresh: true }))).toBe("KEY_ALREADY_SIGNED");
    const again = signOnce({ journal: j, seed, ctx, n: 0, message: mA });
    expect(again.resent).toBe(true);
    expect(again.signature).toEqual(first.signature);
    // a confirmed signature says nothing about the other keys of a typed-in phrase
    expect(code(() => signOnce({ journal: j, seed, ctx, n: 1, message: mB }))).toBe("FRESH_DEVICE");
    j.markSeed(seedTag(seed));
    expect(signOnce({ journal: j, seed, ctx, n: 1, message: mB }).signature).toHaveLength(67);
    // backup and restore on another device
    const saved = j.entries();
    expect(saved).toHaveLength(2);
    const away = createJournal(new MemoryStorage());
    expect(away.merge(saved)).toEqual({ added: 2, conflicts: 0 });
    expect(code(() => signOnce({ journal: away, seed, ctx, n: 0, message: mB, acknowledgedFresh: true }))).toBe("KEY_ALREADY_SIGNED");
    const clash = createJournal(new MemoryStorage());
    signOnce({ journal: clash, seed, ctx, n: 0, message: mB, acknowledgedFresh: true });
    expect(clash.merge(saved)).toEqual({ added: 1, conflicts: 1 });
    expect(clash.get(fingerprint(seed, ctx, 0))!.message).toBe(mB);
    expect(away.merge([{ fingerprint: rnd32(), entry: { message: "0x12" } }, null, { fingerprint: rnd32() }])).toEqual({ added: 0, conflicts: 0 });
    // survives a reload
    const j2 = createJournal(store);
    expect(code(() => signOnce({ journal: j2, seed, ctx, n: 0, message: mB, acknowledgedFresh: true }))).toBe("KEY_ALREADY_SIGNED");
    // an unreadable entry refuses everything
    for (const k of store.map.keys()) if (k.includes("key:" + fingerprint(seed, ctx, 1))) store.setItem(k, "{unreadable");
    const j3 = createJournal(store);
    expect(code(() => signOnce({ journal: j3, seed, ctx, n: 1, message: mB }))).toBe("KEY_ALREADY_SIGNED");
    // no storage: warning required, refusal kept in memory
    const jNone = createJournal(null);
    expect(jNone.available).toBe(false);
    expect(code(() => signOnce({ journal: jNone, seed, ctx, n: 5, message: mA }))).toBe("FRESH_DEVICE");
    signOnce({ journal: jNone, seed, ctx, n: 5, message: mA, acknowledgedFresh: true });
    expect(code(() => signOnce({ journal: jNone, seed, ctx, n: 5, message: mB, acknowledgedFresh: true }))).toBe("KEY_ALREADY_SIGNED");
  });

  it("signingStatus reports new, same and conflict", () => {
    const j = createJournal(new MemoryStorage());
    expect(signingStatus({ journal: j, seed, ctx, n: 9, message: mA }).status).toBe("new");
    signOnce({ journal: j, seed, ctx, n: 9, message: mA, acknowledgedFresh: true });
    expect(signingStatus({ journal: j, seed, ctx, n: 9, message: mA }).status).toBe("same");
    expect(signingStatus({ journal: j, seed, ctx, n: 9, message: mB }).status).toBe("conflict");
  });

  it("a storage that silently drops writes fails the signature before anything is signed", () => {
    let probing = true;
    const broken = {
      map: new Map<string, string>(),
      getItem(k: string) { return this.map.get(k) ?? null; },
      setItem(k: string, v: string) { if (probing || !k.includes(":key:")) this.map.set(k, v); },
      removeItem(k: string) { this.map.delete(k); },
    };
    const j = createJournal(broken);
    probing = false;
    expect(j.available).toBe(true);
    expect(code(() => signOnce({ journal: j, seed, ctx, n: 3, message: mA, acknowledgedFresh: true }))).toBe("JOURNAL_WRITE_FAILED");
  });

  it("export / import format", () => {
    const j = createJournal(new MemoryStorage());
    signOnce({ journal: j, seed, ctx, n: 0, message: mA, action: { kind: "transfer", args: { newKey: rnd32() }, text: "x" }, acknowledgedFresh: true });
    const doc = exportJournal(j);
    expect(doc.format).toBe(JOURNAL_FORMAT);
    expect(doc.format).toBe("pqwots-journal-1");
    const other = createJournal(new MemoryStorage());
    expect(importJournal(other, JSON.stringify(doc))).toEqual({ added: 1, conflicts: 0 });
    expect(importJournal(other, doc)).toEqual({ added: 0, conflicts: 0 });
    expect(code(() => importJournal(other, "not json"))).toBe("BAD_JOURNAL");
    expect(code(() => importJournal(other, { format: "other", entries: [] }))).toBe("BAD_JOURNAL");
    // entries with an uppercase or malformed fingerprint are skipped, as by the old page
    expect(importJournal(other, { format: JOURNAL_FORMAT, entries: [{ fingerprint: "0xABC", entry: { message: mB } }] })).toEqual({ added: 0, conflicts: 0 });
  });
});

describe("journal compatibility with the old page", () => {
  const where = { chainId: 1n, collection: "0x" + "34".repeat(20) };
  it("entries written by wots.js are honoured here, and the reverse", () => {
    const store = new MemoryStorage();
    const seed = rnd32();
    const ctx = pieceContext(where, 7);
    const old = W.createJournal(store);
    (W.signOnce as (p: object) => unknown)({ journal: old, seed, ctx, n: 0, message: rnd32(), action: { kind: "transfer", args: { newKey: rnd32() }, text: "Donner la pièce" }, acknowledgedFresh: true });
    old.markSeed(W.seedTag(seed));
    const mine = createJournal(store);
    expect(mine.knowsSeed(seedTag(seed))).toBe(true);
    expect(code(() => signOnce({ journal: mine, seed, ctx, n: 0, message: rnd32() }))).toBe("KEY_ALREADY_SIGNED");
    signOnce({ journal: mine, seed, ctx, n: 1, message: rnd32() });
    const old2 = W.createJournal(store);
    let refused: string | null = null;
    try { W.signOnce({ journal: old2, seed, ctx, n: 1, message: rnd32(), acknowledgedFresh: true }); } catch (e) { refused = (e as { code: string }).code; }
    expect(refused).toBe("KEY_ALREADY_SIGNED");
    expect(new Set(mine.entries().map((e) => e.fingerprint))).toEqual(new Set(old2.entries().map((e: { fingerprint: string }) => e.fingerprint)));
  });
  it("a backup made by the old page imports here (and ours into its merge)", () => {
    const seed = rnd32();
    const ctx = pieceContext(where, 9);
    const old = W.createJournal(new MemoryStorage());
    W.signOnce({ journal: old, seed, ctx, n: 0, message: rnd32(), acknowledgedFresh: true });
    const oldText = JSON.stringify({ format: "pqwots-journal-1", entries: old.entries() });
    const mine = createJournal(new MemoryStorage());
    expect(importJournal(mine, oldText)).toEqual({ added: 1, conflicts: 0 });
    const back = W.createJournal(new MemoryStorage());
    expect(back.merge(JSON.parse(JSON.stringify(exportJournal(mine))).entries)).toEqual({ added: 1, conflicts: 0 });
  });
});
