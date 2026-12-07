// keccak256 and sha256 in plain TypeScript, ported from test/reference/wots.js (Keccak-f[1600] on 32-bit
// half-words, constants computed at load time). Faster than @noble/hashes on the 66-byte inputs
// that dominate WOTS chains. Verified against known vectors and against viem in the tests.

const RC = new Uint32Array(48); // round constants, (low, high)
const ROT = new Uint8Array(25); // rho rotations
const DEST = new Uint8Array(25); // pi permutation
(function init() {
  let r = 1;
  for (let round = 0; round < 24; round++) {
    for (let j = 0; j < 7; j++) {
      r = ((r << 1) ^ ((r >> 7) * 0x71)) & 0xff;
      if (r & 2) {
        const bit = (1 << j) - 1;
        if (bit < 32) RC[2 * round]! ^= 1 << bit;
        else RC[2 * round + 1]! ^= 1 << (bit - 32);
      }
    }
  }
  let x = 1;
  let y = 0;
  for (let t = 0; t < 24; t++) {
    ROT[x + 5 * y] = (((t + 1) * (t + 2)) / 2) % 64;
    const ny = (2 * x + 3 * y) % 5;
    x = y;
    y = ny;
  }
  for (let px = 0; px < 5; px++) for (let py = 0; py < 5; py++) DEST[px + 5 * py] = py + 5 * ((2 * px + 3 * py) % 5);
})();

const KC = new Uint32Array(10);
const KB = new Uint32Array(50);

function keccakF(s: Uint32Array): void {
  for (let round = 0; round < 24; round++) {
    for (let x = 0; x < 5; x++) {
      KC[2 * x] = s[2 * x]! ^ s[2 * x + 10]! ^ s[2 * x + 20]! ^ s[2 * x + 30]! ^ s[2 * x + 40]!;
      KC[2 * x + 1] = s[2 * x + 1]! ^ s[2 * x + 11]! ^ s[2 * x + 21]! ^ s[2 * x + 31]! ^ s[2 * x + 41]!;
    }
    for (let x = 0; x < 5; x++) {
      const p = 2 * ((x + 4) % 5);
      const n = 2 * ((x + 1) % 5);
      const dl = KC[p]! ^ ((KC[n]! << 1) | (KC[n + 1]! >>> 31));
      const dh = KC[p + 1]! ^ ((KC[n + 1]! << 1) | (KC[n]! >>> 31));
      for (let y = 0; y < 50; y += 10) {
        s[2 * x + y]! ^= dl;
        s[2 * x + y + 1]! ^= dh;
      }
    }
    for (let i = 0; i < 25; i++) {
      const lo = s[2 * i]!;
      const hi = s[2 * i + 1]!;
      const n = ROT[i]!;
      const d = 2 * DEST[i]!;
      if (n === 0) {
        KB[d] = lo;
        KB[d + 1] = hi;
      } else if (n < 32) {
        KB[d] = (lo << n) | (hi >>> (32 - n));
        KB[d + 1] = (hi << n) | (lo >>> (32 - n));
      } else if (n === 32) {
        KB[d] = hi;
        KB[d + 1] = lo;
      } else {
        const m = n - 32;
        KB[d] = (hi << m) | (lo >>> (32 - m));
        KB[d + 1] = (lo << m) | (hi >>> (32 - m));
      }
    }
    for (let y = 0; y < 50; y += 10) {
      for (let x = 0; x < 10; x += 2) {
        const a = y + x;
        const b = y + ((x + 2) % 10);
        const c = y + ((x + 4) % 10);
        s[a] = KB[a]! ^ (~KB[b]! & KB[c]!);
        s[a + 1] = KB[a + 1]! ^ (~KB[b + 1]! & KB[c + 1]!);
      }
    }
    s[0]! ^= RC[2 * round]!;
    s[1]! ^= RC[2 * round + 1]!;
  }
}

const RATE = 136;
const STATE = new Uint32Array(50);
const LAST = new Uint8Array(RATE);

function absorb(s: Uint32Array, data: Uint8Array, off: number): void {
  for (let i = 0; i < RATE / 4; i++) {
    const o = off + 4 * i;
    s[i]! ^= data[o]! | (data[o + 1]! << 8) | (data[o + 2]! << 16) | (data[o + 3]! << 24);
  }
}

/** keccak256 of a byte array, as 32 bytes. Synchronous and not re-entrant (shared scratch state). */
export function keccak256(data: Uint8Array): Uint8Array {
  const s = STATE;
  s.fill(0);
  let off = 0;
  while (data.length - off >= RATE) {
    absorb(s, data, off);
    keccakF(s);
    off += RATE;
  }
  LAST.fill(0);
  LAST.set(data.subarray(off));
  LAST[data.length - off]! ^= 0x01;
  LAST[RATE - 1]! ^= 0x80;
  absorb(s, LAST, 0);
  keccakF(s);
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    const w = s[i]!;
    out[4 * i] = w & 0xff;
    out[4 * i + 1] = (w >>> 8) & 0xff;
    out[4 * i + 2] = (w >>> 16) & 0xff;
    out[4 * i + 3] = w >>> 24;
  }
  return out;
}

// ───────────────────────── sha256 (BIP-39 checksum only) ─────────────────────────

const SHA_K = new Uint32Array(64);
const SHA_H = new Uint32Array(8);
(function init() {
  const frac = (v: number) => ((v - Math.floor(v)) * 4294967296) >>> 0;
  let n = 0;
  for (let p = 2; n < 64; p++) {
    let prime = true;
    for (let d = 2; d * d <= p; d++) {
      if (p % d === 0) {
        prime = false;
        break;
      }
    }
    if (!prime) continue;
    if (n < 8) SHA_H[n] = frac(Math.sqrt(p));
    SHA_K[n++] = frac(Math.cbrt(p));
  }
})();

export function sha256(data: Uint8Array): Uint8Array {
  const h = new Uint32Array(SHA_H);
  const padded = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64);
  padded.set(data);
  padded[data.length] = 0x80;
  const bits = BigInt(data.length) * 8n;
  for (let i = 0; i < 8; i++) padded[padded.length - 1 - i] = Number((bits >> BigInt(8 * i)) & 0xffn);
  const w = new Uint32Array(64);
  const rotr = (v: number, n: number) => (v >>> n) | (v << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = (padded[off + 4 * i]! << 24) | (padded[off + 4 * i + 1]! << 16) | (padded[off + 4 * i + 2]! << 8) | padded[off + 4 * i + 3]!;
    }
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!;
      const b = w[i - 2]!;
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0;
    }
    let a = h[0]!, b = h[1]!, c = h[2]!, d = h[3]!, e = h[4]!, f = h[5]!, g = h[6]!, hh = h[7]!;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const t1 = (hh + S1 + ((e & f) ^ (~e & g)) + SHA_K[i]! + w[i]!) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h[0]! += a;
    h[1]! += b;
    h[2]! += c;
    h[3]! += d;
    h[4]! += e;
    h[5]! += f;
    h[6]! += g;
    h[7]! += hh;
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    const v = h[i]!;
    out[4 * i] = v >>> 24;
    out[4 * i + 1] = (v >>> 16) & 0xff;
    out[4 * i + 2] = (v >>> 8) & 0xff;
    out[4 * i + 3] = v & 0xff;
  }
  return out;
}
