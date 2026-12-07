import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  allowedValues, BACKGROUNDS, COUNT_WEIGHTS, SLOTS, TYPES, traitCount, traitsFromSeed, SeedReader,
  type Hex,
} from "../src/index";

const hexOf = (n: bigint): Hex => `0x${n.toString(16).padStart(64, "0")}`;
const seedOf = (i: number): Hex => `0x${createHash("sha256").update(`cat-${i}`).digest("hex")}`;

/** Compose a seed from (digit, radix) pairs, first draw first: the inverse of SeedReader. */
function compose(draws: [number, number][]): bigint {
  let s = 0n;
  for (const [d, m] of [...draws].reverse()) s = s * BigInt(m) + BigInt(d);
  return s;
}

describe("SeedReader", () => {
  it("is mixed-radix extraction", () => {
    const rd = new SeedReader(hexOf(compose([[7, 10], [3, 5], [99, 100]])));
    expect([rd.draw(10), rd.draw(5), rd.draw(100), rd.draw(7)]).toEqual([7, 3, 99, 0]);
  });
  it("rejects malformed seeds", () => {
    expect(() => traitsFromSeed("0x12" as Hex)).toThrow();
    expect(() => traitsFromSeed(`0x${"g".repeat(64)}` as Hex)).toThrow();
  });
});

describe("traitsFromSeed", () => {
  it("zero seed: ginger, no trait, slate", () => {
    expect(traitsFromSeed(hexOf(0n))).toEqual({
      type: "ginger", bg: 0,
      traits: { head: null, eyes: null, mouth: null, neck: null, mark: null, coat: null },
    });
  });

  // Spec test vector (SPEC.md): every draw spelled out.
  const VECTOR = compose([
    [9995, 10000], // type: 9995 >= 9991 -> schrodinger
    [9990, 10000], // count: 9990 >= 9988 -> 6
    [233, 234], [0, 1], // slot coat (cum 70,115,140,200,230,234), value scruffy
    [0, 230], [11, 12], // slot head, value flower
    [159, 160], [1, 2], // slot mark (pool eyes,mouth,neck,mark), value dark-ears (blaze removed)
    [45, 130], [2, 3], // slot mouth (pool eyes,mouth,neck), value tongue
    [0, 105], [6, 8], // slot eyes, value wink
    [59, 60], [7, 8], // slot neck, value scarf
    [95, 100], // background: 95 >= 93 -> brick
  ]);
  it("spec test vector", () => {
    expect(hexOf(VECTOR)).toBe("0x0000000000000000000000000000000000000000010210aa96eb2cf375a38e6b");
    expect(traitsFromSeed(hexOf(VECTOR))).toEqual({
      type: "schrodinger", bg: 2,
      traits: { head: "flower", eyes: "wink", mouth: "tongue", neck: "scarf", mark: "dark-ears", coat: "scruffy" },
    });
  });

  it("is deterministic and case-insensitive", () => {
    for (let i = 0; i < 200; i++) {
      const s = seedOf(i);
      expect(traitsFromSeed(s)).toEqual(traitsFromSeed(s));
      expect(traitsFromSeed(s.toUpperCase().replace("0X", "0x") as Hex)).toEqual(traitsFromSeed(s));
    }
  });

  it("has the target distributions over 100k seeds", () => {
    const N = 100_000;
    const types = new Map<string, number>(), counts = new Array<number>(7).fill(0), bgs = [0, 0, 0];
    const slotHits = new Map<string, number>(), valueHits = new Map<string, number>();
    const byCount = new Array<number>(7).fill(0);
    for (let i = 0; i < N; i++) {
      const cat = traitsFromSeed(seedOf(i));
      const n = traitCount(cat.traits);
      types.set(cat.type, (types.get(cat.type) ?? 0) + 1);
      counts[n]!++;
      bgs[cat.bg]!++;
      for (const s of SLOTS) {
        const v = cat.traits[s.id];
        if (v === null) continue;
        slotHits.set(s.id, (slotHits.get(s.id) ?? 0) + 1);
        valueHits.set(`${s.id}/${v}`, (valueHits.get(`${s.id}/${v}`) ?? 0) + 1);
        expect(allowedValues(cat.type, s.id).some((x) => x.id === v)).toBe(true); // no blaze where banned
      }
      byCount[n]!++;
    }
    // |observed - expected| <= 5 sigma of a binomial.
    const close = (obs: number, p: number, label: string) => {
      const sd = Math.sqrt(N * p * (1 - p));
      expect(Math.abs(obs - N * p), `${label}: ${obs} vs ${(N * p).toFixed(1)}`).toBeLessThanOrEqual(5 * sd + 1);
    };
    for (const t of TYPES) close(types.get(t.id) ?? 0, t.weight / 10_000, `type ${t.id}`);
    COUNT_WEIGHTS.forEach((w, n) => close(counts[n]!, w / 10_000, `count ${n}`));
    BACKGROUNDS.forEach((b, i) => close(bgs[i]!, b.weight / 100, `bg ${b.id}`));

    // Exact slot inclusion probabilities of weighted sampling without replacement.
    const inclusion = new Map<string, number>(SLOTS.map((s) => [s.id, 0]));
    const walk = (pool: typeof SLOTS, left: number, p: number) => {
      if (left === 0) return;
      const total = pool.reduce((a, s) => a + s.weight, 0);
      for (const s of pool) {
        const q = (p * s.weight) / total;
        inclusion.set(s.id, inclusion.get(s.id)! + q);
        walk(pool.filter((x) => x !== s), left - 1, q);
      }
    };
    COUNT_WEIGHTS.forEach((w, n) => walk(SLOTS, n, w / 10_000));
    for (const s of SLOTS) close(slotHits.get(s.id) ?? 0, inclusion.get(s.id)!, `slot ${s.id}`);

    // Values are uniform inside a slot (the mark slot loses the blaze on 3 types: checked loosely).
    for (const s of SLOTS) {
      if (s.id === "mark") continue;
      const hits = slotHits.get(s.id)!;
      for (const v of s.values) {
        const obs = valueHits.get(`${s.id}/${v.id}`) ?? 0;
        const p = 1 / s.values.length, sd = Math.sqrt(hits * p * (1 - p));
        expect(Math.abs(obs - hits * p), `${s.id}/${v.id}`).toBeLessThanOrEqual(5 * sd + 1);
      }
    }
  });
});
