// The signing journal. A one-time key signs one message only: the journal records, per key
// fingerprint, the message it signed. Storage keys and the export format are those of the old page
// (the first, single-file page), so a journal exported there imports here and vice versa:
//   storage keys   "pqwots:v1:key:<fingerprint>" -> JSON { message, action, time }
//                  "pqwots:v1:seed:<seed tag>"   -> "born:<ms>" for a phrase created on this device
//   export         { "format": "pqwots-journal-1", "entries": [{ "fingerprint", "entry" }] }

import { CoreError } from "./errors.ts";
import { b32, bytesToHex, hex32, type Hex } from "./hex.ts";
import { seedTag } from "./phrase.ts";
import { fingerprint, recover, sign, type Signature } from "./wots.ts";

/** The subset of the Web Storage API the journal needs. The web app passes localStorage. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
  readonly length?: number;
  key?(index: number): string | null;
}

/** In-memory storage with the same interface, for tests and for environments without storage. */
export class MemoryStorage implements KeyValueStorage {
  readonly map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.has(k) ? this.map.get(k)! : null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, String(v));
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return [...this.map.keys()][i] ?? null;
  }
}

/** What a journal entry records. `action` is opaque to the journal (see actions.ts for its shape). */
export interface JournalEntry {
  message: Hex;
  action?: unknown;
  time?: number;
}

/** an entry that could not be parsed: treated as an unknown message, so everything is refused */
export interface CorruptEntry {
  message: null;
  corrupt: true;
}

export interface Journal {
  /** false when there is no working storage: the journal then lives only as long as the object */
  readonly available: boolean;
  /** what this key already signed, or null */
  get(fp: string): JournalEntry | CorruptEntry | null;
  put(fp: string, entry: JournalEntry): boolean;
  /**
   * Is this device's journal complete for this seed? Only if the phrase was born here (`markSeed`
   * at creation) and the storage has not been cleared since. A typed-in phrase may have signed
   * elsewhere, or here before a wipe: the device then guarantees nothing, for none of its keys, and
   * the warning is required for every signature.
   */
  knowsSeed(tag: string): boolean;
  markSeed(tag: string): boolean;
  /** every signature entry, for backup */
  entries(): { fingerprint: string; entry: JournalEntry }[];
  /** imports entries without ever replacing an existing one */
  merge(list: readonly unknown[]): { added: number; conflicts: number };
}

export const JOURNAL_PREFIX = "pqwots:v1:";
export const JOURNAL_FORMAT = "pqwots-journal-1";

export function createJournal(storage: KeyValueStorage | null | undefined, now: () => number = Date.now): Journal {
  const memory = new Map<string, string>();
  let available = false;
  if (storage) {
    try {
      const probe = JOURNAL_PREFIX + "probe";
      storage.setItem(probe, "1");
      available = storage.getItem(probe) === "1";
      storage.removeItem?.(probe);
    } catch {
      available = false;
    }
  }
  const read = (k: string): string | null => {
    if (memory.has(k)) return memory.get(k)!;
    if (!available || !storage) return null;
    try {
      return storage.getItem(k);
    } catch {
      return null;
    }
  };
  const write = (k: string, v: string): boolean => {
    memory.set(k, v);
    if (!available || !storage) return false;
    try {
      storage.setItem(k, v);
      return storage.getItem(k) === v;
    } catch {
      return false;
    }
  };
  const keyName = (fp: string) => JOURNAL_PREFIX + "key:" + bytesToHex(b32(fp));
  const KEY_PREFIX = JOURNAL_PREFIX + "key:";

  return {
    get available() {
      return available;
    },
    get(fp) {
      const raw = read(keyName(fp));
      if (raw === null || raw === undefined) return null;
      try {
        const entry = JSON.parse(raw);
        if (entry && typeof entry.message === "string") return entry as JournalEntry;
      } catch {
        /* unreadable entry: handled below */
      }
      return { message: null, corrupt: true };
    },
    put(fp, entry) {
      return write(keyName(fp), JSON.stringify(entry));
    },
    knowsSeed(tag) {
      const v = available ? read(JOURNAL_PREFIX + "seed:" + tag) : null;
      return typeof v === "string" && v.startsWith("born:");
    },
    markSeed(tag) {
      return write(JOURNAL_PREFIX + "seed:" + tag, "born:" + now());
    },
    entries() {
      const out: { fingerprint: string; entry: JournalEntry }[] = [];
      const seen = new Set<string>();
      const push = (k: string, raw: string | null) => {
        if (!k.startsWith(KEY_PREFIX) || seen.has(k)) return;
        seen.add(k);
        try {
          const e = JSON.parse(raw ?? "");
          if (e && typeof e.message === "string") out.push({ fingerprint: k.slice(KEY_PREFIX.length), entry: e });
        } catch {
          /* unreadable: skipped here, refused at signing time */
        }
      };
      for (const [k, v] of memory) push(k, v);
      if (available && storage && typeof storage.length === "number" && storage.key) {
        for (let i = 0; i < storage.length; i++) {
          const k = storage.key(i);
          if (k) push(k, storage.getItem(k));
        }
      }
      return out;
    },
    merge(list) {
      let added = 0;
      let conflicts = 0;
      for (const raw of list) {
        const item = raw as { fingerprint?: unknown; entry?: { message?: unknown } } | null;
        if (!item || !item.entry || typeof item.entry.message !== "string" || !/^0x[0-9a-f]{64}$/.test(item.entry.message)) continue;
        if (typeof item.fingerprint !== "string") continue;
        let k: string;
        try {
          k = keyName(item.fingerprint);
        } catch {
          continue;
        }
        const existing = read(k);
        if (existing === null || existing === undefined) {
          if (write(k, JSON.stringify(item.entry)) || !available) added++;
          continue;
        }
        let same = false;
        try {
          same = JSON.parse(existing).message === item.entry.message;
        } catch {
          /* unreadable local entry: conflict */
        }
        if (!same) conflicts++;
      }
      return { added, conflicts };
    },
  };
}

// ───────────────────────── export and import ─────────────────────────

export interface JournalExport {
  format: typeof JOURNAL_FORMAT;
  entries: { fingerprint: string; entry: JournalEntry }[];
}

/** the backup document, same format as the old page; stringify it with JSON.stringify */
export function exportJournal(journal: Journal): JournalExport {
  return { format: JOURNAL_FORMAT, entries: journal.entries() };
}

/**
 * Imports a backup (text or parsed object). Throws BAD_JOURNAL if it is not a journal. Entries with a
 * malformed fingerprint or message are skipped. `conflicts` counts keys that signed a different
 * message on the two devices: the UI must tell the user to sign nothing more for those pieces.
 */
export function importJournal(journal: Journal, data: string | unknown): { added: number; conflicts: number } {
  let doc: unknown = data;
  if (typeof data === "string") {
    try {
      doc = JSON.parse(data);
    } catch {
      doc = null;
    }
  }
  const d = doc as { format?: unknown; entries?: unknown } | null;
  if (!d || d.format !== JOURNAL_FORMAT || !Array.isArray(d.entries)) throw new CoreError("BAD_JOURNAL", "This text is not a signing journal.");
  const list = d.entries.filter((e) => e && typeof e.fingerprint === "string" && /^0x[0-9a-f]{64}$/.test(e.fingerprint));
  return journal.merge(list);
}

// ───────────────────────── signing through the journal ─────────────────────────

export type SigningState = "new" | "same" | "conflict";

export interface SigningStatus {
  status: SigningState;
  fingerprint: Hex;
  /** the device cannot vouch for this key: the user must acknowledge the warning before a new signature */
  fresh: boolean;
  existing: JournalEntry | CorruptEntry | null;
}

/** what `signOnce` would do, without signing anything */
export function signingStatus(p: { journal: Journal; seed: string; ctx: string; n: number; message: string }): SigningStatus {
  const fp = fingerprint(p.seed, p.ctx, p.n);
  const existing = p.journal.get(fp);
  const fresh = !p.journal.available || !p.journal.knowsSeed(seedTag(p.seed));
  if (!existing) return { status: "new", fingerprint: fp, fresh, existing: null };
  if (existing.message === hex32(p.message)) return { status: "same", fingerprint: fp, fresh: false, existing };
  return { status: "conflict", fingerprint: fp, fresh, existing };
}

/**
 * The only signing path for applications.
 *  - refuses (KEY_ALREADY_SIGNED) if this key already signed another message;
 *  - returns the same signature for the same message (re-sending a pending action);
 *  - refuses (FRESH_DEVICE) if the phrase was not born on this device, or the device cannot keep a
 *    journal, unless the caller had the warning acknowledged (`acknowledgedFresh`), and this for every
 *    new key: an acknowledged signature says nothing about the other keys;
 *  - writes the message to the journal BEFORE computing the signature.
 */
export function signOnce(p: {
  journal: Journal;
  seed: string;
  ctx: string;
  n: number;
  message: string;
  action?: unknown;
  acknowledgedFresh?: boolean;
  now?: () => number;
}): { signature: Signature; fingerprint: Hex; message: Hex; resent: boolean } {
  if (!p.journal) throw new CoreError("NO_JOURNAL", "A journal is required.");
  const m = hex32(p.message);
  const { status, fingerprint: fp, fresh, existing } = signingStatus({ journal: p.journal, seed: p.seed, ctx: p.ctx, n: p.n, message: m });
  if (status === "conflict") {
    throw new CoreError("KEY_ALREADY_SIGNED", "This key has already signed another message. For safety it will sign nothing else.", existing);
  }
  if (status === "new") {
    if (fresh && p.acknowledgedFresh !== true) {
      throw new CoreError("FRESH_DEVICE", "This device has no signing history for this phrase.");
    }
    const stored = p.journal.put(fp, { message: m, action: p.action ?? null, time: (p.now ?? Date.now)() });
    if (p.journal.available && !stored) throw new CoreError("JOURNAL_WRITE_FAILED", "The signature could not be written to the journal.");
  }
  const signature = sign(p.seed, p.ctx, p.n, m);
  if (recover(m, signature, p.ctx) !== fp) throw new CoreError("SELF_CHECK", "The signature does not verify.");
  return { signature, fingerprint: fp, message: m, resent: status === "same" };
}
