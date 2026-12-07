// Typed errors with stable codes. The UI maps `code` (never `message`) to what it shows, so codes
// are part of the public API: add new ones, never rename or reuse old ones.

export type ErrorCode =
  // encoding and input
  | "BAD_HEX"
  | "BAD_INT"
  | "BAD_BYTES32"
  | "BAD_ADDRESS"
  | "BAD_ABI"
  | "BAD_ENTROPY"
  | "BAD_SIGNATURE"
  | "BAD_TREE"
  | "BAD_AMOUNT"
  | "BAD_ID"
  // phrase
  | "BAD_PHRASE_LENGTH"
  | "BAD_PHRASE_WORD"
  | "BAD_PHRASE_CHECKSUM"
  | "VERIFY_MISMATCH"
  // receiving codes
  | "BAD_CODE"
  | "BAD_CODE_CHECKSUM"
  | "CODE_WRONG_PIECE"
  | "CODE_CURRENT_KEY"
  // keys
  | "INDEX_OVERFLOW"
  | "ZERO_KEY"
  | "CURRENT_KEY"
  | "USED_KEY"
  | "CONTEXT_MISMATCH"
  // journal and signing
  | "NO_JOURNAL"
  | "KEY_ALREADY_SIGNED"
  | "FRESH_DEVICE"
  | "JOURNAL_WRITE_FAILED"
  | "SELF_CHECK"
  | "BAD_JOURNAL"
  | "ACTION_STALE"
  | "UNKNOWN_ACTION"
  | "SESSION_CHANGED"
  // chain reads
  | "READ_FAILED"
  | "WRONG_CHAIN"
  | "CROSS_CHECK_FAILED"
  | "CROSS_CHECK_MISMATCH"
  | "ABORTED"
  // piece and market state
  | "NO_PIECE"
  | "NOT_OWNER"
  | "NOT_LISTED"
  | "ZERO_PAYEE"
  | "PRICE_RANGE"
  | "NO_ACCEPTABLE_BID"
  | "BID_BELOW_MIN"
  | "BID_TOO_LOW"
  // a contract revert, `detail.reason` holds the revert string
  | "REVERT";

export class CoreError extends Error {
  override readonly name = "CoreError";
  readonly code: ErrorCode;
  readonly detail: unknown;

  constructor(code: ErrorCode, message: string, detail?: unknown) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

export function isCoreError(e: unknown, code?: ErrorCode): e is CoreError {
  return e instanceof CoreError && (code === undefined || e.code === code);
}

/** The revert strings of Collection.sol and PunkVault.sol, with an English explanation each. */
export const REVERT_REASONS: Readonly<Record<string, string>> = Object.freeze({
  "sold out": "all public pieces are minted",
  "price": "the amount sent does not match the price, which may have changed in the meantime",
  "locked": "a bid cannot be withdrawn during its first hour",
  "price moved": "the punk price changed in the meantime",
  "key": "the proposed key has already been used",
  "not holder": "this account does not hold this BuyMeAPunk",
  "claimed": "this BuyMeAPunk has already claimed its piece",
  "reserve empty": "the BuyMeAPunk reserve is exhausted",
  "not listed": "this piece is no longer for sale",
  "bid": "a bid at least as high already exists",
  "not bidder": "this bid is not yours",
  "no piece": "this piece does not exist",
  "signature": "the signature does not match the current state of the piece",
  "not for sale": "this punk is not publicly for sale",
  "not enough": "the vault does not have enough spendable funds",
  "not bought": "the punk purchase did not go through",
  "not open": "the mint is not open yet",
  "slot": "this founder slot is out of range or already claimed",
  "proof": "the founder proof does not match",
});

/**
 * Recognises a known revert string in any error (viem, EIP-1193 or raw JSON-RPC) and returns it as a
 * CoreError with code REVERT and `detail.reason`; returns null for anything else. Same matching
 * rule as the old page: the first "revert" / "reverted:" followed by lowercase words.
 */
export function revertError(e: unknown): CoreError | null {
  const msg = String((e && typeof e === "object" && "message" in e ? (e as { message: unknown }).message : e) ?? "");
  const m = /revert(?:ed)?:?\s*([a-z ]+)/i.exec(msg);
  const reason = m?.[1]?.trim();
  if (!reason) return null;
  const text = REVERT_REASONS[reason];
  if (!text) return null;
  return new CoreError("REVERT", `The chain would refuse this transaction: ${text}.`, { reason });
}
