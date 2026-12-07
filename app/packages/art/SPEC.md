# @pq/art specification

Traits from a 32-byte seed, and the 24x24 rendering. The TypeScript in `src/` is the reference
implementation; a Solidity renderer must reproduce both parts bit for bit. Algorithm version 1.

## 1. Seed to traits

### PRNG: mixed-radix extraction

The seed (`seedOf(id)`, 32 bytes) is read as one unsigned 256-bit integer `s`, big-endian
(`uint256(bytes32)` in Solidity). Every random choice consumes it by division:

```
draw(m):            // uniform integer in [0, m), m >= 1
    r = s % m
    s = s / m       // integer division
    return r
```

No hashing is involved. Because the seed is a keccak output, `s` is uniform over `[0, 2^256)`,
and the moduli of one cat multiply to less than `2^103`, so each draw is uniform to within
`2^-130`. In Solidity this is `r = s % m; s /= m;` on a `uint256`.

Weighted choice over an ordered list of integer weights `w[0..k-1]`:

```
pick(w):
    r = draw(sum(w))
    for i in 0..k-1:
        if r < w[i]: return i
        r = r - w[i]
```

### Draw order

1. **Type**: `pick([4000, 3400, 2479, 88, 24, 9])` over `ginger, grey, white, zombie, alien, schrodinger`.
2. **Trait count** `n`: `pick([8, 333, 3560, 4501, 1420, 166, 12])`, the index is `n` (0..6). This
   is the CryptoPunks attribute-count histogram with the single 7-attribute punk folded into 6.
3. **Slots**, `n` times. `pool` starts as the ordered list
   `head 70, eyes 45, mouth 25, neck 60, mark 30, coat 4` (name and weight).
   - `i = pick(weights of pool)`; `slot = pool[i]`; remove `pool[i]`, keeping the order of the rest.
   - `values` = the slot's value list below, in that order. For the `mark` slot, if the type is
     `white`, `alien` or `schrodinger`, `blaze` is removed first (so `values = [spot, dark-ears]`).
   - `traits[slot] = values[draw(len(values))]`.
4. **Background**: `pick([80, 13, 7])` over `slate, purple, brick` (index 0..2).

Slots not drawn are `null` ("None" in the UI). The background is not a trait.

### Value lists (draw order; id = public id, name = display name, py = the original Python generator name)

| slot | values (id: Display Name, python) |
|---|---|
| head | small-ears: Small Ears (petites), big-ears: Big Ears (grandes), folded-ears: Folded Ears (pliées), lynx-ears: Lynx Ears (lynx), tuft: Tuft (houppe), beanie: Beanie (bonnet), cap: Cap (casquette), beret: Beret (béret), headband: Headband (bandeau), bucket-hat: Bucket Hat (bob), forehead-goggles: Forehead Goggles (lunettes de labo, head), flower: Flower (fleur) |
| eyes | round-glasses: Round Glasses (lunettes rondes), sunglasses: Sunglasses (lunettes noires), lab-goggles: Lab Goggles (lunettes de labo), visor: Visor (visière), monocle: Monocle, half-closed: Half-Closed (mi-clos), wink: Wink (clin d'œil), asleep: Asleep (endormi) |
| mouth | feather: Feather (plume), pipe: Pipe, tongue: Tongue (langue) |
| neck | collar: Collar (collier), crystal: Crystal (cristal), cube: Cube, key: Key (clé), bell: Bell (clochette), bow-tie: Bow Tie (nœud papillon), bandana: Bandana (foulard), scarf: Scarf (écharpe) |
| mark | spot: Spot (tache), blaze: Blaze (liste), dark-ears: Dark Ears (oreilles sombres) |
| coat | scruffy: Scruffy (hirsute) |

Types: ginger: Ginger (roux, coat "roux tigré"), grey: Grey (gris, "gris tigré"),
white: White (blanc, "blanc"), zombie: Zombie, alien: Alien, schrodinger: Schrödinger.
Backgrounds: slate (99,133,150), purple (130,112,150), brick (150,92,90).
The single source of these tables is `src/catalog.ts`.

### Test vectors

- `0x00…00` (zero): ginger, no trait, slate.
- `0x0000000000000000000000000000000000000000010210aa96eb2cf375a38e6b`: built from the draws
  (digit/modulus) 9995/10000 type schrodinger, 9990/10000 n=6, 233/234 coat, 0/1 scruffy,
  0/230 head, 11/12 flower, 159/160 mark, 1/2 dark-ears, 45/130 mouth, 2/3 tongue, 0/105 eyes,
  6/8 wink, 59/60 neck, 7/8 scarf, 95/100 brick. See `test/seed.test.ts`.

Differences from `build` in gen10.py of the original Python generator: gen10 shuffles exact counts with Python's
`random`; here each cat is independent, so the counts match the targets only in expectation
(checked over 100k seeds in the tests). gen10 does not apply `slots.EXCLUDE` and neither does this.

## 2. Rendering

Port of `gen10.draw` (`head.render` -> `traits.render` -> `coats.draw`, plus the Schrödinger
effect). Verified pixel for pixel against the Python on 1,095 cases (`golden/`). Order:

1. **Grid** (`src/grid.ts`, head.py `build`): template `BASE`; ear shape rows; crown tuft cells;
   scruffy tufts (literal port of the Python loop, including Python negative indexing); mark:
   `dark-ears` turns every `O`/`P` of rows 0..5 into `M`; `spot`/`blaze` cells are only written over
   `O`, `s`, `W`.
2. **Coat** (coats.py `draw`): each character to a colour from the type's coat. `M` = each channel
   `trunc(v*0.55)` if `sum(fur) > 150`, else `min(255, trunc(v*1.8+30))`. `L` = the coat's white
   colour if `sum(fur) < 600`, else `trunc(v*0.82)` of the fur. All eyes are blue (80,160,235) /
   amber (240,170,30).
3. **Type effects**: zombie red eyes and rot spots; alien teal irises and skin dots.
4. **Expressions**: asleep, half-closed, wink, then tongue.
5. **Neck**: none = the collar row becomes fur and the pendant cell below becomes white (or fur);
   scarf overlay; otherwise collar stud (10,17) and pendant cell copied from (9,18), then the
   pendant cells. Cube adds a glow: `trunc(c*0.5 + k*0.5)` with k = (120,250,255) on 5 cells.
6. **Overlays**: mouth item, eyewear, headwear, in that order (later wins).
7. **Schrödinger** only: with `src` a copy of the image, every pixel equal to the background whose
   source `src[x-2][y+1]` (in bounds) is not the background becomes `trunc(bg*0.5 + src*0.5)` per
   channel: a second state of the cat, 2 px left and 1 px up, half transparent.

Float formulas are evaluated as IEEE doubles then truncated, exactly like Python `int()`. Integer
equivalents for Solidity, checked exhaustively over 0..255: `trunc(v*0.55) = v*55/100`,
`trunc(v*1.8+30) = (v*18+300)/10`, `trunc(a*0.5+b*0.5) = (a+b)/2`. Not equivalent:
`trunc(v*0.82)` differs from `v*82/100` at v = 150 (float gives 122); it is only reached by the
white coat (234,228,216), where both agree, but the simplest on-chain port hardcodes the derived
`M`/`L` colours of the six coats.

### Deliberate deviation from gen10

In gen10 the eye expressions (mi-clos, clin d'œil, endormi) and the tongue (langue) share the
single trait key `expr`, so a cat that draws both keeps only the last one drawn. Here both are
drawn: their pixels are disjoint and nothing drawn later touches the tongue cells. The golden
script renders such cases the same way (eye expression render, tongue cells from the tongue
render), see `golden/gen_golden.py`.

## 3. Images

- `toSvg(cat, {scale})`: `viewBox="0 0 24 24"`, `shape-rendering="crispEdges"`, one background
  rect, then one `<rect>` per horizontal run of a non-background colour. About 8 KB on average.
- `toPngDataUri(cat, {scale})` / `gridToPng`: pure TypeScript RGB PNG (stored deflate), browser
  and node.

## 4. Rarity

`rarityRanks(cats)`: for each cat, `score = f(type) * Π f(slot value)` over the six slots, where
`f(x)` is the share of the set holding value `x` in that dimension and an empty slot counts as the
value `none` (so "no hat" is itself a frequency). Lowest score = rarest = rank 1. Ties are broken
by input order (pass cats sorted by id), so ranks are a permutation of 1..N. Computed as a sum of
logarithms. The background does not count. `traitCounts(cats)` returns the per-dimension counts
used, including `none`, the shape of `/api/traits.json`.
