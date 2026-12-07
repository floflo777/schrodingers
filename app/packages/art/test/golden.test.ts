// Golden tests: the TS renderer must equal the Python design (the original Python generator, gen10.draw) pixel for
// pixel. golden/golden.json is produced by golden/gen_golden.py (run `npm run golden`).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { emptyTraits, renderGrid, SLOTS, TYPES, type Cat } from "../src/index";

interface GoldenCase { type: string; slots: Record<string, string>; bg: number; rgb: string }
const golden: { cases: GoldenCase[] } = JSON.parse(
  readFileSync(new URL("../golden/golden.json", import.meta.url), "utf8"),
);

/** Python vocabulary -> public ids, through the catalog's `py` names (also tests the table). */
function toCat(c: GoldenCase): Cat {
  const type = TYPES.find((t) => t.py === c.type);
  if (!type) throw new Error(`no type for ${c.type}`);
  const traits = emptyTraits();
  for (const [slotPy, valuePy] of Object.entries(c.slots)) {
    const slot = SLOTS.find((s) => s.py === slotPy);
    const value = slot?.values.find((v) => v.py === valuePy);
    if (!slot || !value) throw new Error(`no id for ${slotPy}=${valuePy}`);
    traits[slot.id] = value.id;
  }
  return { type: type.id, traits, bg: c.bg };
}

describe("golden renders vs the original Python generator", () => {
  it("has a large case set covering every value of every slot on every type", () => {
    expect(golden.cases.length).toBeGreaterThan(1000);
    for (const t of TYPES)
      for (const s of SLOTS)
        for (const v of s.values)
          expect(golden.cases.some((c) => c.type === t.py && c.slots[s.py] === v.py)).toBe(true);
  });

  it("matches every case pixel for pixel", () => {
    const failures: string[] = [];
    for (const [i, c] of golden.cases.entries()) {
      const want = Buffer.from(c.rgb, "base64");
      const got = renderGrid(toCat(c));
      if (!Buffer.from(got).equals(want)) {
        let first = -1, n = 0;
        for (let p = 0; p < 576; p++)
          if (got[p * 3] !== want[p * 3] || got[p * 3 + 1] !== want[p * 3 + 1] || got[p * 3 + 2] !== want[p * 3 + 2]) {
            n++;
            if (first < 0) first = p;
          }
        failures.push(`#${i} ${c.type} ${JSON.stringify(c.slots)} bg${c.bg}: ${n} px differ, first at (${first % 24},${Math.floor(first / 24)})`);
      }
    }
    expect(failures.slice(0, 20)).toEqual([]);
  });
});
