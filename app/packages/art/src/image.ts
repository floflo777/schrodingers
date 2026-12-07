// Image encoders for a rendered 24x24 grid: SVG (the main format) and PNG (pure TypeScript,
// stored deflate blocks, so it runs in the browser and in node without zlib).

import { BACKGROUNDS } from "./catalog";
import { SIZE } from "./grid";
import { renderGrid, type Cat, type Pixels } from "./render";

const hex2 = (v: number): string => v.toString(16).padStart(2, "0");

function colourAt(px: Pixels, i: number): string {
  return `#${hex2(px[i]!)}${hex2(px[i + 1]!)}${hex2(px[i + 2]!)}`;
}

export interface SvgOptions {
  /** Pixel size of one cat pixel in the width/height attributes (the viewBox stays 24x24). Default 10. */
  scale?: number;
}

/**
 * Crisp SVG: one background rect, then one <rect> per horizontal run of a non-background colour.
 * Coordinates are in grid units (viewBox 0 0 24 24); scale only sets the intrinsic size.
 */
export function toSvg(cat: Cat, opts: SvgOptions = {}): string {
  return gridToSvg(renderGrid(cat), BACKGROUNDS[cat.bg]!.rgb, opts.scale ?? 10);
}

export function gridToSvg(px: Pixels, bg: readonly [number, number, number], scale = 10): string {
  const bgHex = `#${hex2(bg[0])}${hex2(bg[1])}${hex2(bg[2])}`;
  const w = SIZE * scale;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" width="${w}" height="${w}" shape-rendering="crispEdges">`,
    `<rect width="${SIZE}" height="${SIZE}" fill="${bgHex}"/>`,
  ];
  for (let y = 0; y < SIZE; y++) {
    let x = 0;
    while (x < SIZE) {
      const col = colourAt(px, (y * SIZE + x) * 3);
      let end = x + 1;
      while (end < SIZE && colourAt(px, (y * SIZE + end) * 3) === col) end++;
      if (col !== bgHex) parts.push(`<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${col}"/>`);
      x = end;
    }
  }
  parts.push("</svg>");
  return parts.join("");
}

// ---- PNG -------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const v of bytes) {
    a = (a + v) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

const u32 = (v: number): number[] => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];

function chunk(type: string, data: Uint8Array): number[] {
  const body = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) body[i] = type.charCodeAt(i);
  body.set(data, 4);
  return [...u32(data.length), ...body, ...u32(crc32(body))];
}

/** RGB PNG of a grid scaled by an integer factor (nearest neighbour). */
export function gridToPng(px: Pixels, scale = 1): Uint8Array {
  const w = SIZE * scale;
  // Raw scanlines: filter byte 0 then RGB.
  const raw = new Uint8Array(w * (w * 3 + 1));
  let o = 0;
  for (let y = 0; y < w; y++) {
    raw[o++] = 0;
    for (let x = 0; x < w; x++) {
      const i = ((Math.floor(y / scale) * SIZE) + Math.floor(x / scale)) * 3;
      raw[o++] = px[i]!;
      raw[o++] = px[i + 1]!;
      raw[o++] = px[i + 2]!;
    }
  }
  // zlib stream of stored (uncompressed) deflate blocks of at most 65535 bytes.
  const z: number[] = [0x78, 0x01];
  for (let p = 0; p < raw.length || p === 0; p += 65535) {
    const len = Math.min(65535, raw.length - p);
    const last = p + len >= raw.length ? 1 : 0;
    z.push(last, len & 255, len >>> 8, ~len & 255, (~len >>> 8) & 255);
    for (let i = 0; i < len; i++) z.push(raw[p + i]!);
  }
  z.push(...u32(adler32(raw)));
  const ihdr = new Uint8Array([...u32(w), ...u32(w), 8, 2, 0, 0, 0]); // 8-bit RGB
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk("IHDR", ihdr),
    ...chunk("IDAT", new Uint8Array(z)),
    ...chunk("IEND", new Uint8Array(0)),
  ]);
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!, b = bytes[i + 1], c = bytes[i + 2];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    s += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + (b === undefined ? "=" : B64[(n >> 6) & 63]!) +
      (c === undefined ? "=" : B64[n & 63]!);
  }
  return s;
}

/** data:image/png;base64 URI of a cat, scaled by an integer factor (default 1 = 24x24). */
export function toPngDataUri(cat: Cat, opts: { scale?: number } = {}): string {
  return `data:image/png;base64,${base64(gridToPng(renderGrid(cat), opts.scale ?? 1))}`;
}
