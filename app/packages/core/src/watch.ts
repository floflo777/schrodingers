// Local memory of a phrase's pieces, per device. Keyed by the seed tag (reveals nothing about the
// phrase): the ids this device has seen held by the phrase or handed a receiving code for, the
// accounts that minted with it, and whether a complete search was ever done here. Nothing secret:
// this memory only avoids searching the whole collection at every visit. Same storage key and
// format as the old page ("pqwots:v1:watch:<chainId>:<collection>:<tag>").

import type { CoreConfig } from "./collection.ts";
import { JOURNAL_PREFIX, type KeyValueStorage } from "./journal.ts";

export interface WatchData {
  ids: number[];
  /** account -> block up to which its Minted events were read (the new app may simply store 0) */
  mints: Record<string, number>;
  /** a complete search was done on this device, or the phrase was born here */
  full: boolean;
}

export interface WatchStore {
  load(): WatchData;
  save(w: WatchData): boolean;
  /** remember a piece (most recent 2,000 kept) */
  add(id: number): void;
  remove(id: number): void;
  /** remember an account that mints with this phrase, before the mint is sent */
  addMintAccount(account: string): void;
  markFull(): void;
}

export function watchKey(cfg: CoreConfig, tag: string): string {
  return `${JOURNAL_PREFIX}watch:${cfg.chainId}:${cfg.collection}:${tag}`;
}

export function createWatchStore(storage: KeyValueStorage | null | undefined, cfg: CoreConfig, tag: string): WatchStore {
  const name = watchKey(cfg, tag);
  let memory: string | null = null; // used when storage is missing or failing
  const readRaw = (): string | null => {
    try {
      return storage ? storage.getItem(name) ?? memory : memory;
    } catch {
      return memory;
    }
  };
  const load = (): WatchData => {
    let w: { ids?: unknown; mints?: unknown; full?: unknown } = {};
    try {
      const v = JSON.parse(readRaw() ?? "null");
      if (v && typeof v === "object") w = v;
    } catch {
      /* unreadable: start empty */
    }
    return {
      ids: Array.isArray(w.ids) ? w.ids.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < 10000) : [],
      mints: w.mints && typeof w.mints === "object"
        ? Object.fromEntries(Object.entries(w.mints as Record<string, unknown>).filter((e): e is [string, number] => /^0x[0-9a-f]{40}$/.test(e[0]) && Number.isInteger(e[1])))
        : {},
      full: w.full === true,
    };
  };
  const save = (w: WatchData): boolean => {
    const text = JSON.stringify(w);
    memory = text;
    if (!storage) return false;
    try {
      storage.setItem(name, text);
      return true;
    } catch {
      return false;
    }
  };
  return {
    load,
    save,
    add(id) {
      const w = load();
      if (w.ids.includes(id)) return;
      w.ids.push(id);
      if (w.ids.length > 2000) w.ids = w.ids.slice(-2000);
      save(w);
    },
    remove(id) {
      const w = load();
      if (!w.ids.includes(id)) return;
      w.ids = w.ids.filter((i) => i !== id);
      save(w);
    },
    addMintAccount(account) {
      const a = account.toLowerCase();
      const w = load();
      if (a in w.mints) return;
      w.mints[a] = 0;
      save(w);
    },
    markFull() {
      const w = load();
      w.full = true;
      save(w);
    },
  };
}
