// The 24-word phrase. It encodes 256 bits of randomness and an 8-bit sha256 checksum, exactly like
// BIP-39 (English list). The master seed is the randomness itself (32 bytes), not a BIP-39 PBKDF2
// seed. Each key context binds the chain and contract address, so one phrase gives unrelated keys
// on every deployment. Nothing here touches the network.

import { CoreError } from "./errors.ts";
import { b32, bytesToHex, concat, u256, utf8, type Hex } from "./hex.ts";
import { keccak256, sha256 } from "./keccak.ts";
import { WORDS } from "./wordlist.ts";

export type RandomBytes = (length: number) => Uint8Array;

/** default randomness: WebCrypto, available in browsers, workers and Node >= 19 */
export const defaultRandom: RandomBytes = (length) => {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
};

const INDEX = new Map<string, number>(WORDS.map((w, i) => [w, i]));

export function wordlist(): string[] {
  return WORDS.slice();
}

export function entropyToPhrase(entropy: Uint8Array): string {
  if (!(entropy instanceof Uint8Array) || entropy.length !== 32) throw new CoreError("BAD_ENTROPY", "32 bytes of entropy were expected.");
  let bits = 0n;
  for (const b of entropy) bits = (bits << 8n) | BigInt(b);
  bits = (bits << 8n) | BigInt(sha256(entropy)[0]!);
  const words: string[] = [];
  for (let i = 23; i >= 0; i--) words.push(WORDS[Number((bits >> BigInt(11 * i)) & 2047n)]!);
  return words.join(" ");
}

/** lowercase words, any whitespace accepted as separator */
export function normalizePhrase(phrase: string): string[] {
  return String(phrase).normalize("NFKD").toLowerCase().split(/[^a-z]+/).filter(Boolean); // commas, numbers, line breaks: anything not a letter separates words
}

/**
 * The 32 bytes of entropy of a phrase. Throws CoreError BAD_PHRASE_LENGTH (detail.count),
 * BAD_PHRASE_WORD (detail.position, 1-based, and detail.word) or BAD_PHRASE_CHECKSUM.
 */
export function phraseToEntropy(phrase: string): Uint8Array {
  const words = normalizePhrase(phrase);
  if (words.length !== 24) throw new CoreError("BAD_PHRASE_LENGTH", `The phrase must have 24 words, this one has ${words.length}.`, { count: words.length });
  let bits = 0n;
  for (let i = 0; i < 24; i++) {
    const idx = INDEX.get(words[i]!);
    if (idx === undefined) throw new CoreError("BAD_PHRASE_WORD", `Word ${i + 1} is not in the word list.`, { position: i + 1, word: words[i] });
    bits = (bits << 11n) | BigInt(idx);
  }
  const check = Number(bits & 0xffn);
  const entropy = u256(bits >> 8n);
  if (sha256(entropy)[0] !== check) throw new CoreError("BAD_PHRASE_CHECKSUM", "This phrase is not valid: a word is probably wrong or misplaced.");
  return entropy;
}

/** true if the phrase is valid (24 known words with a correct checksum) */
export function isValidPhrase(phrase: string): boolean {
  try {
    phraseToEntropy(phrase);
    return true;
  } catch {
    return false;
  }
}

export function generatePhrase(random: RandomBytes = defaultRandom): string {
  const entropy = random(32);
  if (entropy.length !== 32) throw new CoreError("BAD_ENTROPY", "32 bytes of entropy were expected.");
  return entropyToPhrase(entropy);
}

/** master seed (bytes32) of a phrase */
export function masterSeed(phrase: string): Hex {
  return bytesToHex(phraseToEntropy(phrase));
}

/** public tag of a seed, to find its local journal entries without revealing anything about the seed */
export function seedTag(seed: string): Hex {
  return bytesToHex(keccak256(concat([b32(seed), utf8("journal")])).subarray(0, 8));
}

/**
 * Three distinct word positions (0-based, sorted) to check that a new phrase was written down,
 * drawn without modulo bias exactly like the old page.
 */
export function pickVerifyPositions(random: RandomBytes = defaultRandom, count = 3): number[] {
  const picks = new Set<number>();
  while (picks.size < count) {
    const r = random(1)[0]!;
    if (r < 240) picks.add(r % 24);
  }
  return [...picks].sort((a, b) => a - b);
}

/**
 * Checks the words typed back at `positions` (answers[k] is the word for positions[k]). Throws
 * VERIFY_MISMATCH with detail.position (1-based) at the first wrong word.
 */
export function checkVerifyWords(phrase: string, positions: readonly number[], answers: readonly string[]): void {
  const words = normalizePhrase(phrase);
  positions.forEach((p, k) => {
    if ((answers[k] ?? "").trim().toLowerCase() !== words[p]) {
      throw new CoreError("VERIFY_MISMATCH", `Word ${p + 1} does not match. Check your copy.`, { position: p + 1 });
    }
  });
}
