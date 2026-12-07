import { describe, expect, it } from "vitest";
import { generatePhrase, makeConfig, mintContext, Session } from "../src/index.ts";

// A mint key index can stay unused for ever: the page reserves the index when the transaction leaves,
// and that transaction may be cancelled or dropped. Cats minted with the following indexes must still
// be recognised as held by the phrase.
const cfg = makeConfig({ chainId: 1, collection: "0xdAa0eab47b6378A1826fAa684e5199725BF9432c" });
const one = ("0x" + "0".repeat(63) + "1") as `0x${string}`, zero = ("0x" + "0".repeat(64)) as `0x${string}`;

async function walk(usedIdx: number[]) {
  const s = Session.open(generatePhrase(), cfg);
  const ctx = mintContext(s.where, "0x4cd6435ce1c6e391779e234a12bcd2b3fbc47c39");
  const used = usedIdx.map((n) => s.key(ctx, n).slice(2).toLowerCase());
  const reader = async (cs: readonly { data: string }[]) => cs.map((c) => (used.some((u) => c.data.toLowerCase().includes(u)) ? one : zero));
  await s.usedMintKeys(reader as never, [ctx]);
  const known = s.knownMintKeys(ctx);
  return usedIdx.filter((n) => known.includes(s.key(ctx, n))).length;
}

describe("used mint keys", () => {
  it("finds 14 keys in a row", async () => { expect(await walk([...Array(14).keys()])).toBe(14); });
  it("finds the keys after one skipped index", async () => { expect(await walk([0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])).toBe(14); });
  it("finds the keys after several skipped indexes", async () => { expect(await walk([0, 2, 3, 4, 8, 9, 10, 20, 21])).toBe(9); });
  it("stops after a long run of unused indexes", async () => { expect(await walk([0, 1, 40])).toBe(2); });
});
