import { describe, expect, it } from "vitest";
import { emptyTraits, rarityRanks, traitCounts, type Rated } from "../src/index";

const cat = (type: Rated["type"], t: Partial<Rated["traits"]> = {}): Rated => ({ type, traits: { ...emptyTraits(), ...t } });

describe("rarity", () => {
  const cats: Rated[] = [
    cat("ginger"),
    cat("ginger", { neck: "collar" }),
    cat("ginger", { neck: "collar" }),
    cat("grey", { neck: "collar" }),
    cat("alien", { coat: "scruffy" }),
  ];
  it("counts values with none per slot", () => {
    const c = traitCounts(cats);
    expect(c.type).toEqual({ ginger: 3, grey: 1, alien: 1 });
    expect(c.neck).toEqual({ none: 2, collar: 3 });
    expect(c.coat).toEqual({ none: 4, scruffy: 1 });
    expect(c.head).toEqual({ none: 5 });
  });
  it("ranks by product of frequencies, ties by input order", () => {
    // scores (x 1/5^7, dropping all-none dimensions): alien 1*2*1=2, grey 1*3*4=12,
    // ginger+none 3*2*4=24, ginger+collar 3*3*4=36 (twice)
    expect(rarityRanks(cats)).toEqual([3, 4, 5, 2, 1]);
  });
});
