import type { Activity, CatDetail, CatSummary, CatType, Hex, Listing, Stats, Traits } from "@shared/api";
import { ACTIVITY_GROUPS } from "@shared/api";
import { CONFIG } from "@/config";
import { DEFAULT_CURVE, priceFor } from "@/lib/pricing";
import { NotFoundError, type ActivityPage, type CatsResponse, type DataSource, type TraitCounts } from "./types";

// A simulated collection, deterministic for a given page load: ~50 hours of mint history (a fast
// opening hour, then a slow equilibrium), BMAP and founder claims, listings, sales, bids, transfers
// and punk purchases by the vault. The public mint schedule continues a few hours into the future,
// so polling shows new mints arriving live. Trait distributions follow gen10.py of the original Python generator.
// Development only: loaded as its own chunk when CONFIG.DATA_SOURCE === "fixtures".

// ───────────────────────── randomness ─────────────────────────
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(0x5eed_ca75);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const expo = (mean: number) => -Math.log(1 - rand()) * mean;
const hex = (bytes: number): Hex => {
  let s = "0x";
  for (let i = 0; i < bytes; i++) s += Math.floor(rand() * 256).toString(16).padStart(2, "0");
  return s as Hex;
};
function weighted<K extends string | number>(w: Record<K, number>): K {
  const entries = Object.entries(w) as [K, number][];
  let r = rand() * entries.reduce((s, [, v]) => s + v, 0);
  for (const [k, v] of entries) if ((r -= v) < 0) return k;
  return entries[entries.length - 1]![0];
}
const ETH = 10n ** 18n;
const ethWei = (x: number): bigint => BigInt(Math.round(x * 1e6)) * 10n ** 12n;

// ───────────────────────── traits (slots.py of the original Python generator, in English) ─────────────────────────
const SLOT_VALUES: Record<keyof Traits, string[]> = {
  head: ["small ears", "big ears", "folded ears", "lynx ears", "tuft", "beanie", "cap", "beret", "headband", "bucket hat", "lab goggles", "flower"],
  eyes: ["round glasses", "shades", "lab specs", "visor", "monocle", "half-closed", "wink", "sleepy"],
  mouth: ["feather", "pipe", "tongue"],
  neck: ["collar", "crystal", "cube", "key", "bell", "bow tie", "bandana", "scarf"],
  mark: ["spot", "blaze", "dark ears"],
  coat: ["scruffy"],
};
const SLOT_WEIGHT: Record<keyof Traits, number> = { head: 70, eyes: 45, mouth: 25, neck: 60, mark: 30, coat: 4 };
const NCOUNT: Record<number, number> = { 0: 8, 1: 333, 2: 3560, 3: 4501, 4: 1420, 5: 166, 6: 12 };
const TYPE_COUNT: Record<CatType, number> = { ginger: 4000, grey: 3400, white: 2479, zombie: 88, alien: 24, schrodinger: 9 };

function shuffled<T>(xs: T[]): T[] {
  for (let i = xs.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [xs[i], xs[j]] = [xs[j]!, xs[i]!]; }
  return xs;
}
const TYPE_DECK = shuffled(Object.entries(TYPE_COUNT).flatMap(([k, n]) => Array<CatType>(n).fill(k as CatType)));
const COUNT_DECK = shuffled(Object.entries(NCOUNT).flatMap(([k, n]) => Array<number>(n).fill(Number(k))));

function makeTraits(type: CatType, n: number): Traits {
  const t: Traits = { head: null, eyes: null, mouth: null, neck: null, mark: null, coat: null };
  const pool = Object.keys(SLOT_WEIGHT) as (keyof Traits)[];
  for (let i = 0; i < n && pool.length; i++) {
    const s = weighted(Object.fromEntries(pool.map((p) => [p, SLOT_WEIGHT[p]])) as Record<keyof Traits, number>);
    pool.splice(pool.indexOf(s), 1);
    let vals = SLOT_VALUES[s];
    if (s === "mark" && (type === "white" || type === "alien" || type === "schrodinger")) vals = vals.filter((v) => v !== "blaze");
    if (s === "mark" && t.head) vals = vals.filter((v) => v !== "dark ears");
    t[s] = pick(vals);
  }
  return t;
}

// ───────────────────────── the mint schedule ─────────────────────────
const NOW0 = Math.floor(Date.now() / 1000);
const MINT_START = NOW0 - 5.5 * 3600 - 1234;
const CLAIM_START = MINT_START - 24 * 3600; // most BMAP claims come in the day before the public mint
const PUBLIC_SUPPLY = CONFIG.MAX_SUPPLY - CONFIG.RESERVED.bmap - CONFIG.RESERVED.founder; // immutable in the contract
const BLOCK0 = 21_400_000;
const blockAt = (t: number) => BLOCK0 + Math.floor((t - MINT_START + 2 * 86400) / 12);
const COLLECTORS: Hex[] = Array.from({ length: 420 }, () => hex(20));
const collector = () => COLLECTORS[Math.min(COLLECTORS.length - 1, Math.floor(expo(90)))]!; // a few whales, a long tail

interface MintRec {
  at: number; kind: "public" | "bmap" | "founder"; price: bigint; minter: Hex;
}
const mints: MintRec[] = [];
{
  // demand: buyers arrive faster when the price is low; the first half hour is a rush
  let t = MINT_START, n = 0;
  while (t < NOW0 + 4 * 3600 && t < MINT_START + CONFIG.MINT_WINDOW && n < PUBLIC_SUPPLY) {
    const pEth = Number(priceFor(DEFAULT_CURVE, n, PUBLIC_SUPPLY, MINT_START, t)) / 1e18;
    t += Math.max(1, Math.round(t - MINT_START < 1800 ? expo(5 + 120 * pEth) : expo(3 + 430 * pEth)));
    const p = priceFor(DEFAULT_CURVE, n, PUBLIC_SUPPLY, MINT_START, t);
    n++;
    mints.push({ at: t, kind: "public", price: p, minter: collector() });
  }
  for (let i = 0; i < 214; i++) mints.push({ at: CLAIM_START + Math.floor(rand() * (24 * 3600 + (NOW0 - MINT_START))), kind: "bmap", price: 0n, minter: collector() });
  for (let i = 0; i < 96; i++) mints.push({ at: CLAIM_START + Math.floor(rand() * 24 * 3600), kind: "founder", price: 0n, minter: collector() });
  mints.sort((a, b) => a.at - b.at);
}

// ───────────────────────── cats and market history ─────────────────────────
interface CatRec extends Omit<CatDetail, "rank" | "history"> { history: Activity[] }
const cats: CatRec[] = [];
const events: Activity[] = [];
const ev = (e: Omit<Activity, "tx" | "block">): Activity => {
  const a: Activity = { ...e, tx: hex(32), block: blockAt(e.at) };
  events.push(a);
  return a;
};

const TYPE_PREMIUM: Record<CatType, number> = { ginger: 1, grey: 1, white: 1.15, zombie: 30, alien: 90, schrodinger: 260 };
const MARKET_END = NOW0 - 30;

mints.forEach((m, id) => {
  const type = TYPE_DECK[id]!;
  const traits = makeTraits(type, COUNT_DECK[id]!);
  const key = hex(32);
  const cat: CatRec = {
    id, type, traits, traitCount: Object.values(traits).filter(Boolean).length, bg: weighted({ 0: 80, 1: 13, 2: 7 }),
    listing: null, bid: null, lastSale: null, keyTag: key.slice(2, 18),
    seed: hex(32), key, mintedAt: m.at, mintPrice: m.price.toString(), mintKind: m.kind, history: [],
  };
  cats.push(cat);
  cat.history.push(ev({ kind: "mint", id, price: m.price.toString(), actor: m.minter, at: m.at }));
  if (m.at > NOW0 - 1800) return; // too fresh (or in the future): no market life yet

  // a short market life: list, maybe sell, maybe relist; bids; gifts
  const value = 0.024 * TYPE_PREMIUM[type] * (1 + 0.25 * cat.traitCount) * Math.exp((rand() - 0.3) * 1.1);
  let t = m.at;
  let owner = m.minter;
  for (let round = 0; round < 3; round++) {
    if (rand() > (round === 0 ? 0.42 : 0.3)) break;
    t += Math.floor(expo(5 * 3600)) + 120;
    if (t > MARKET_END) break;
    const ask = value * (0.85 + rand() * 1.6);
    cat.listing = { price: ethWei(ask).toString(), payee: owner, at: t } as Listing; // `at`: proposed API addition
    cat.history.push(ev({ kind: "list", id, price: cat.listing.price, actor: owner, at: t }));
    const r = rand();
    const t2 = t + Math.floor(expo(6 * 3600)) + 60;
    if (t2 > MARKET_END) break;
    if (r < 0.5) {
      const buyer = collector();
      cat.lastSale = { price: cat.listing.price, at: t2, tx: hex(32) };
      const sale = ev({ kind: "sale", id, price: cat.listing.price, actor: buyer, at: t2 });
      cat.lastSale.tx = sale.tx;
      cat.history.push(sale);
      cat.listing = null; owner = buyer; cat.key = hex(32); cat.keyTag = cat.key.slice(2, 18);
      t = t2;
    } else if (r < 0.68) {
      cat.history.push(ev({ kind: "unlist", id, price: null, actor: owner, at: t2 }));
      cat.listing = null; t = t2;
    } else break; // stays listed
  }
  if (rand() < 0.07) {
    const tb = m.at + Math.floor(rand() * (MARKET_END - m.at));
    const bidder = collector();
    const amount = ethWei(value * (0.45 + rand() * 0.4)).toString();
    cat.history.push(ev({ kind: "bid", id, price: amount, actor: bidder, at: tb }));
    if (rand() < 0.25 && tb + 3700 < MARKET_END) cat.history.push(ev({ kind: "bidWithdrawn", id, price: amount, actor: bidder, at: tb + 3700 }));
    else cat.bid = { amount, bidder, lockedUntil: tb + 3600 };
  }
  if (rand() < 0.04) {
    const tt = m.at + Math.floor(rand() * (MARKET_END - m.at));
    if (!cat.listing && (!cat.lastSale || tt > cat.lastSale.at)) {
      cat.history.push(ev({ kind: "transfer", id, price: null, actor: null, at: tt }));
      cat.key = hex(32); cat.keyTag = cat.key.slice(2, 18);
    }
  }
  cat.history.sort((a, b) => b.at - a.at);
});

// ───────────────────────── the vault ─────────────────────────
const PUNK_CANDIDATES = [3842, 1190, 7311, 5017, 9032, 266, 4410, 8152];
interface PunkBuy { at: number; punk: number; price: bigint }
const punkBuys: PunkBuy[] = [];
{
  let revenue = 0n, spent = 0n, next = 0;
  for (const m of mints) {
    if (m.at > MARKET_END) break;
    revenue += m.price;
    const cost = ethWei(24 + rand() * 5);
    // the vault vests deposits over an hour, so buy a while after the money is there
    if (revenue - spent >= cost + CONFIG.PUNK_REWARD && next < PUNK_CANDIDATES.length) {
      const at = m.at + 3600 + Math.floor(rand() * 7200);
      if (at > MARKET_END) break;
      punkBuys.push({ at, punk: PUNK_CANDIDATES[next++]!, price: cost });
      spent += cost + CONFIG.PUNK_REWARD;
      ev({ kind: "punkBought", id: punkBuys.at(-1)!.punk, price: cost.toString(), actor: collector(), at });
    }
  }
}
events.sort((a, b) => a.at - b.at || a.block - b.block);

// ───────────────────────── views at a given time ─────────────────────────
const now = () => Math.floor(Date.now() / 1000);
function countAt(t: number): number { // number of cats minted at or before t (binary search)
  let lo = 0, hi = mints.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (mints[mid]!.at <= t) lo = mid + 1; else hi = mid; }
  return lo;
}
function eventsAt(t: number): number {
  let lo = 0, hi = events.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (events[mid]!.at <= t) lo = mid + 1; else hi = mid; }
  return lo;
}

let rankCache: { n: number; ranks: Int32Array } | null = null;
function ranks(n: number): Int32Array {
  if (rankCache?.n === n) return rankCache.ranks;
  const freq = new Map<string, number>();
  const bump = (k: string) => freq.set(k, (freq.get(k) ?? 0) + 1);
  const keys = (c: CatRec) => [`type:${c.type}`, `n:${c.traitCount}`, ...Object.entries(c.traits).map(([s, v]) => `${s}:${v ?? "none"}`)];
  for (let i = 0; i < n; i++) keys(cats[i]!).forEach(bump);
  const score = cats.slice(0, n).map((c, i) => ({ i, s: keys(c).reduce((acc, k) => acc - Math.log(freq.get(k)! / n), 0) }));
  score.sort((a, b) => b.s - a.s || a.i - b.i);
  const r = new Int32Array(n);
  score.forEach(({ i }, pos) => { r[i] = pos + 1; });
  rankCache = { n, ranks: r };
  return r;
}
const summary = (c: CatRec, rank: number): CatSummary => ({
  id: c.id, type: c.type, traits: c.traits, traitCount: c.traitCount, rank, bg: c.bg,
  listing: c.listing, bid: c.bid, lastSale: c.lastSale, keyTag: c.keyTag,
});
const envelope = (t: number) => ({ block: blockAt(t), updatedAt: t });
const delay = <T,>(v: T, ms = 120): Promise<T> => new Promise((r) => setTimeout(() => r(structuredClone(v)), ms));

function stats(): Stats {
  const t = now();
  const n = countAt(t);
  const visible = mints.slice(0, n);
  const minted = { public: 0, bmap: 0, founder: 0, total: n };
  let revenue = 0n, recent = 0n;
  for (const m of visible) { minted[m.kind]++; revenue += m.price; if (t - m.at < 3600) recent += (m.price * BigInt(3600 - (t - m.at))) / 3600n; }
  const bought = punkBuys.filter((b) => b.at <= t);
  const balance = revenue - bought.reduce((s, b) => s + b.price + CONFIG.PUNK_REWARD, 0n);
  const live = cats.slice(0, n);
  const listed = live.filter((c) => c.listing);
  const floor = listed.reduce<bigint | null>((f, c) => { const p = BigInt(c.listing!.price); return f === null || p < f ? p : f; }, null);
  const sales = events.slice(0, eventsAt(t)).filter((e) => e.kind === "sale");
  const day = sales.filter((e) => t - e.at < 86400);
  const sum = (xs: Activity[]) => xs.reduce((s, e) => s + BigInt(e.price ?? "0"), 0n);
  return {
    ...envelope(t),
    maxSupply: CONFIG.MAX_SUPPLY,
    reserved: { ...CONFIG.RESERVED },
    minted,
    publicSupply: PUBLIC_SUPPLY,
    mintStart: MINT_START,
    publicMinted: minted.public,
    targetDuration: CONFIG.TARGET_DURATION,
    pacePrice: CONFIG.PACE_PRICE.toString(),
    maxPrice: CONFIG.MAX_PRICE.toString(),
    doubling: Number(CONFIG.DOUBLING),
    mintWindow: CONFIG.MINT_WINDOW,
    mintOpen: t >= MINT_START && t < MINT_START + CONFIG.MINT_WINDOW && minted.public < PUBLIC_SUPPLY,
    vault: { balance: balance.toString(), spendable: (balance > recent ? balance - recent : 0n).toString(), punks: bought.map((b) => b.punk) },
    market: { floor: floor?.toString() ?? null, listed: listed.length, volume: sum(sales).toString(), sales24h: day.length, volume24h: sum(day).toString() },
    rendererSet: false,
  };
}

export const fixtureSource: DataSource = {
  stats: () => delay(stats()),
  punkFloor: () => { const t = now(); return delay({ punk: 3100, price: (30n * 10n ** 18n).toString(), block: blockAt(t), updatedAt: t }); },
  cats: () => {
    const t = now(), n = countAt(t), r = ranks(n);
    const res: CatsResponse = { ...envelope(t), cats: cats.slice(0, n).map((c, i) => summary(c, r[i]!)) };
    return delay(res, 250);
  },
  cat: (id) => {
    const t = now(), n = countAt(t);
    if (!Number.isInteger(id) || id < 0 || id >= n) return Promise.reject(new NotFoundError(`cat ${id}`));
    const c = cats[id]!;
    return delay<CatDetail>({ ...c, ...summary(c, ranks(n)[id]!), seed: c.seed, key: c.key, mintedAt: c.mintedAt, mintPrice: c.mintPrice, mintKind: c.mintKind, history: c.history });
  },
  activity: (before, kind) => {
    const t = now();
    const upto = eventsAt(t);
    const items: Activity[] = [];
    for (let i = upto - 1; i >= 0 && items.length < 50; i--) {
      const e = events[i]!;
      if ((before === undefined || e.block < before) && (!kind || (ACTIVITY_GROUPS[kind] as readonly string[]).includes(e.kind))) items.push(e);
    }
    const page: ActivityPage = { ...envelope(t), items };
    return delay(page);
  },
  traits: () => {
    const t = now(), n = countAt(t);
    const counts = { type: {}, head: {}, eyes: {}, mouth: {}, neck: {}, mark: {}, coat: {} } as TraitCounts["counts"];
    for (let i = 0; i < n; i++) {
      const c = cats[i]!;
      counts.type[c.type] = (counts.type[c.type] ?? 0) + 1;
      for (const [s, v] of Object.entries(c.traits) as [keyof Traits, string | null][]) {
        const k = v ?? "none";
        counts[s][k] = (counts[s][k] ?? 0) + 1;
      }
    }
    return delay<TraitCounts>({ ...envelope(t), counts });
  },
};

export const FIXTURE_INFO = { mintStart: MINT_START, total: mints.length, ETH };
