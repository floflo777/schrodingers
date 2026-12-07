import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { gridToPng, renderGrid, toPngDataUri, toSvg, traitsFromSeed, type Cat, type Hex } from "../src/index";

const cats: Cat[] = [
  { type: "schrodinger", bg: 2, traits: { head: "beanie", eyes: "monocle", mouth: "pipe", neck: "cube", mark: "spot", coat: "scruffy" } },
  { type: "ginger", bg: 0, traits: { head: null, eyes: null, mouth: null, neck: null, mark: null, coat: null } },
  traitsFromSeed(`0x${"ab".repeat(32)}` as Hex),
];

/** Rasterize our own SVG output back to pixels (only the subset we emit). */
function rasterize(svg: string): Uint8Array {
  const px = new Uint8Array(24 * 24 * 3);
  for (const m of svg.matchAll(/<rect (?:x="(\d+)" y="(\d+)" )?width="(\d+)" height="(\d+)" fill="#([0-9a-f]{6})"\/>/g)) {
    const [x, y, w, h] = [Number(m[1] ?? 0), Number(m[2] ?? 0), Number(m[3]), Number(m[4])];
    const c = [0, 2, 4].map((k) => parseInt(m[5]!.slice(k, k + 2), 16));
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) px.set(c, (yy * 24 + xx) * 3);
  }
  return px;
}

describe("toSvg", () => {
  it("is crisp, sized by scale, and redraws the exact grid", () => {
    for (const cat of cats) {
      const svg = toSvg(cat, { scale: 12 });
      expect(svg).toContain('shape-rendering="crispEdges"');
      expect(svg).toContain('width="288" height="288"');
      expect(rasterize(svg)).toEqual(renderGrid(cat));
      expect(svg.length).toBeLessThan(12_000);
    }
  });
});

describe("PNG", () => {
  it("decodes back to the grid at scale 1 and 3", () => {
    for (const cat of cats)
      for (const scale of [1, 3]) {
        const png = gridToPng(renderGrid(cat), scale);
        const w = 24 * scale;
        expect([...png.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const idatLen = new DataView(png.buffer).getUint32(33);
        const raw = inflateSync(png.slice(41, 41 + idatLen));
        const grid = renderGrid(cat);
        for (let y = 0; y < w; y++)
          for (let x = 0; x < w; x++)
            for (let k = 0; k < 3; k++)
              expect(raw[y * (w * 3 + 1) + 1 + x * 3 + k]).toBe(grid[(Math.floor(y / scale) * 24 + Math.floor(x / scale)) * 3 + k]);
      }
    expect(toPngDataUri(cats[0]!)).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
  });
});
