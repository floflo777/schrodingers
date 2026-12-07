// User actions: the signed ones (give, list, change price, cancel a listing, accept a bid, re-send)
// and the plain transactions (mint, BMAP claim, founder claim, buy, bid, withdraw bid, withdraw,
// vault buy). Port of the "signed actions", "receive, buy, bid" and "mint" parts of the first single-file page.
// Every check runs BEFORE signing: a signed action that would fail on chain burns the key for nothing.
// Sending is left to the app (wallet); simulating before sending is recommended, as the page did.

import { calldata, txs, type TxRequest } from "./calldata.ts";
import { assertReceivable, col, crossCheck, readUint, type CoreConfig, type PieceState } from "./collection.ts";
import { CoreError } from "./errors.ts";
import { formatEth, shortKey } from "./format.ts";
import { checksumAddress, flag, keccakHex, MAX_U96, normalizeAddress, utf8, word, wordInt, ZERO_ADDRESS, type Address, type Hex } from "./hex.ts";
import type { Journal, JournalEntry } from "./journal.ts";
import { signingStatus, signOnce } from "./journal.ts";
import { assertBidAmount, BID_LOCK, DEFAULT_MINT_MARGIN_PERCENT, withMargin } from "./price.ts";
import { readAll, type BatchReader } from "./reader.ts";
import type { Session } from "./session.ts";
import { founderContext, founderKey, founderLeaf, merkleVerify, messageAcceptBid, messageList, messageTransfer, parseReceiveCode, type OwnedKey, type Signature } from "./wots.ts";

/** event topics the app looks for in receipts and logs */
export const TOPICS = {
  minted: keccakHex(utf8("Minted(uint256,bytes32,uint256,bytes32,uint8)")),
  moved: keccakHex(utf8("Moved(uint256,bytes32,bytes32)")),
  punkBought: keccakHex(utf8("PunkBought(uint256,uint256,address)")),
};

// ───────────────────────── signed actions ─────────────────────────

/**
 * A signed action. The message is always recomputed from it, which is what allows re-sending the
 * exact same signature later. Stored as is in the journal entry (`entry.action`), same shape as the
 * old page: amounts are decimal strings, addresses and keys lowercase hex.
 */
export type SignedAction =
  | { kind: "transfer"; args: { newKey: Hex }; text: string }
  | { kind: "list"; args: { price: string; payee: Address; nextKey: Hex }; text: string }
  | { kind: "accept"; args: { minPrice: string; payee: Address; nextKey: Hex }; text: string };

/** the message the current key of `piece` signs for `action` */
export function actionMessage(cfg: CoreConfig, piece: { id: number; key: Hex }, action: SignedAction): Hex {
  const base = { chainId: cfg.chainId, collection: cfg.collection, id: piece.id, currentKey: piece.key };
  if (action.kind === "transfer") return messageTransfer({ ...base, newKey: action.args.newKey });
  if (action.kind === "list") return messageList({ ...base, price: BigInt(action.args.price), payee: action.args.payee, nextKey: action.args.nextKey });
  if (action.kind === "accept") return messageAcceptBid({ ...base, minPrice: BigInt(action.args.minPrice), payee: action.args.payee, nextKey: action.args.nextKey });
  throw new CoreError("UNKNOWN_ACTION", "Unknown action.");
}

/** the transaction that carries a signed action; anyone may send it, with no value */
export function actionTx(cfg: CoreConfig, id: number, action: SignedAction, sig: Signature): TxRequest {
  let data: Hex;
  if (action.kind === "transfer") data = calldata.transfer(id, action.args.newKey, sig);
  else if (action.kind === "list") data = calldata.list(id, BigInt(action.args.price), action.args.payee, action.args.nextKey, sig);
  else if (action.kind === "accept") data = calldata.acceptBid(id, BigInt(action.args.minPrice), action.args.payee, action.args.nextKey, sig);
  else throw new CoreError("UNKNOWN_ACTION", "Unknown action.");
  return { to: cfg.collection, data, value: 0n };
}

/** the key an action hands the piece to (destination or the holder's next key) */
export const actionDestination = (action: SignedAction): Hex => (action.kind === "transfer" ? action.args.newKey : action.args.nextKey);

/** a payee address: valid, EIP-55 checked if mixed case, not zero */
export function parsePayee(text: string): Address {
  const a = normalizeAddress(String(text).trim());
  if (a === ZERO_ADDRESS) throw new CoreError("ZERO_PAYEE", "The payee address cannot be zero.");
  return a;
}

/** "Give": hand the piece to the key in a receiving code made by the recipient */
export async function buildGiveAction(session: Session, reader: BatchReader, piece: PieceState, code: string): Promise<SignedAction> {
  const parsed = parseReceiveCode(code, session.where);
  if (Number(parsed.id) !== piece.id) throw new CoreError("CODE_WRONG_PIECE", `This receiving code was made for piece #${parsed.id}, not this one.`, { id: Number(parsed.id) });
  if (parsed.key === piece.key) throw new CoreError("CODE_CURRENT_KEY", "This code names the key that already holds the piece.");
  await assertReceivable(reader, session.cfg, piece.id, parsed.key);
  return { kind: "transfer", args: { newKey: parsed.key }, text: `Give piece #${piece.id} to key ${shortKey(parsed.key)}. This gift is final.` };
}

/** "List" or "Change price": the piece moves to the seller's next key and is listed */
export async function buildListAction(session: Session, reader: BatchReader, piece: PieceState, p: { price: bigint; payee: string }): Promise<SignedAction> {
  if (p.price <= 0n || p.price > MAX_U96) throw new CoreError("PRICE_RANGE", "The price must be greater than zero.");
  const payee = parsePayee(p.payee);
  const next = await session.nextPieceKey(reader, piece.id);
  return {
    kind: "list",
    args: { price: p.price.toString(), payee, nextKey: next.fingerprint },
    text: `List piece #${piece.id} for ${formatEth(p.price)}. Proceeds go to ${checksumAddress(payee)}. The piece stays yours until someone buys it.`,
  };
}

/**
 * "Accept bid": sell to the bid standing at execution time if it reaches `minPrice`; otherwise the
 * piece only moves to the seller's next key. `now` (chain time, seconds) adds the audit F5 warning:
 * after its first hour a bid can be withdrawn just before the acceptance executes.
 */
export async function buildAcceptAction(session: Session, reader: BatchReader, piece: PieceState, p: { minPrice: bigint; payee: string; now?: number | bigint | null }): Promise<SignedAction> {
  if (p.minPrice < 0n || p.minPrice > MAX_U96) throw new CoreError("PRICE_RANGE", "Amount too high.");
  const payee = parsePayee(p.payee);
  if (!piece.bid || !piece.bid.acceptable) throw new CoreError("NO_ACCEPTABLE_BID", "There is no acceptable bid on this piece any more.");
  if (piece.bid.amount < p.minPrice) {
    throw new CoreError("BID_BELOW_MIN", `The current bid is ${formatEth(piece.bid.amount)}, below your minimum.`, { amount: piece.bid.amount });
  }
  const next = await session.nextPieceKey(reader, piece.id);
  const old = p.now !== null && p.now !== undefined && BigInt(p.now) >= piece.bid.time + BID_LOCK;
  return {
    kind: "accept",
    args: { minPrice: p.minPrice.toString(), payee, nextKey: next.fingerprint },
    text: `Sell piece #${piece.id} to the bid standing at execution time, provided it reaches ${formatEth(p.minPrice)}. The current bid is ${formatEth(piece.bid.amount)}. Proceeds go to ${checksumAddress(payee)}. If no bid reaches this minimum at that moment, nothing is sold and the piece stays yours.`
      + (old ? " This bid is more than an hour old: its bidder can still withdraw it before your acceptance executes." : ""),
  };
}

/** "Cancel listing": the piece simply moves to the holder's next key, which clears the listing */
export async function buildCancelAction(session: Session, reader: BatchReader, piece: PieceState): Promise<SignedAction> {
  const next = await session.nextPieceKey(reader, piece.id);
  return { kind: "transfer", args: { newKey: next.fingerprint }, text: `Take piece #${piece.id} off sale. It simply moves to your next key.` };
}

/** the pending signed action of a key, as stored in its journal entry, or null if unreadable */
export function pendingAction(entry: JournalEntry | { message: null } | null): SignedAction | null {
  const a = entry && (entry as JournalEntry).action;
  if (!a || typeof a !== "object") return null;
  const kind = (a as { kind?: unknown }).kind;
  return kind === "transfer" || kind === "list" || kind === "accept" ? (a as SignedAction) : null;
}

/**
 * "Re-send": a prepare function that returns the action already signed by the current key, after
 * checking it still matches the piece state (otherwise ACTION_STALE).
 */
export function resendPrepare(cfg: CoreConfig): Prepare {
  return async (fresh, entry) => {
    const action = pendingAction(entry);
    if (!action || !entry || actionMessage(cfg, fresh, action) !== entry.message) {
      throw new CoreError("ACTION_STALE", "The recorded action no longer matches the state of the piece.");
    }
    return action;
  };
}

/** receives the freshly read piece and the journal entry of its current key, returns the action */
export type Prepare = (piece: PieceState & { own: OwnedKey }, pendingEntry: JournalEntry | { message: null } | null) => Promise<SignedAction>;

/** what the UI must show before a NEW signature, and get approved */
export interface SignConfirmation {
  piece: PieceState & { own: OwnedKey };
  action: SignedAction;
  /** the device cannot vouch that this key never signed elsewhere: show the warning and require a checkbox */
  fresh: boolean;
  /** false when this browser cannot keep a journal at all (different warning text) */
  journalAvailable: boolean;
}

export type SignResult =
  | { status: "cancelled" }
  | { status: "signed"; tx: TxRequest; signature: Signature; resent: boolean; action: SignedAction; piece: PieceState & { own: OwnedKey } };

/**
 * Signs (or re-signs identically) an action on piece `id`. Order of checks, as the old page:
 *  1. re-read the piece; it must be held by a key of the session (NOT_OWNER otherwise);
 *  2. `prepare` builds the action from the fresh state;
 *  3. journal status: a key that signed something else refuses (KEY_ALREADY_SIGNED);
 *  4. for a new signature: the destination key must be receivable (contract canReceive), the wallet
 *     must confirm the node's reads (crossCheck, when `walletReader` is given), then `confirm` must
 *     approve (the UI dialog; `fresh` means the user ticked the warning);
 *  5. the session must still be the same one (`isCurrent`), then signOnce journals and signs.
 * Returns the transaction to send (or to hand to a relayer). Re-sending the same action needs no
 * confirmation and returns the very same signature.
 */
export async function signAction(p: {
  session: Session;
  journal: Journal;
  reader: BatchReader;
  walletReader?: BatchReader | null;
  id: number;
  prepare: Prepare;
  confirm: (c: SignConfirmation) => Promise<boolean>;
  isCurrent?: () => boolean;
}): Promise<SignResult> {
  const { session, journal, reader } = p;
  const piece = await session.readPiece(reader, p.id);
  if (!piece || !piece.own) throw new CoreError("NOT_OWNER", "This piece is no longer held by a key of this phrase.", { piece });
  const owned = piece as PieceState & { own: OwnedKey };
  const pendingEntry = journal.get(owned.own.fingerprint);
  const action = await p.prepare(owned, pendingEntry);
  const message = actionMessage(session.cfg, owned, action);
  const st = signingStatus({ journal, seed: session.seed, ctx: owned.ctx, n: owned.own.n, message });
  if (st.status === "conflict") {
    throw new CoreError("KEY_ALREADY_SIGNED", "The current key of this piece already signed another action on this device. For safety it will sign nothing else: send the action already signed.", st.existing);
  }
  let acknowledged = false;
  if (st.status === "new") {
    const dest = actionDestination(action);
    await assertReceivable(reader, session.cfg, owned.id, dest);
    await crossCheck(p.walletReader, session.cfg, owned, dest);
    const ok = await p.confirm({ piece: owned, action, fresh: st.fresh, journalAvailable: journal.available });
    if (!ok) return { status: "cancelled" };
    if (!session.isOpen || (p.isCurrent && !p.isCurrent())) throw new CoreError("SESSION_CHANGED", "The phrase was removed. Nothing was signed.");
    acknowledged = st.fresh;
  }
  const { signature, resent } = signOnce({ journal, seed: session.seed, ctx: owned.ctx, n: owned.own.n, message, action, acknowledgedFresh: acknowledged });
  return { status: "signed", tx: actionTx(session.cfg, owned.id, action, signature), signature, resent, action, piece: owned };
}

// ───────────────────────── plain transactions ─────────────────────────

/** Mint: next mint key of `account`, current price, value = price + margin (default 5%). */
export async function prepareMint(session: Session, reader: BatchReader, p: { account: string; marginPercent?: number }): Promise<{ tx: TxRequest; key: OwnedKey; price: bigint }> {
  const key = await session.nextMintKey(reader, p.account);
  const price = await readUint(reader, session.cfg, "price");
  return { tx: txs.mint(session.cfg.collection, key.fingerprint, withMargin(price, p.marginPercent ?? DEFAULT_MINT_MARGIN_PERCENT)), key, price };
}

/** Free BMAP claim from the account holding BuyMeAPunk `bmapId`, with that account's next mint key. */
export async function prepareClaimBmap(session: Session, reader: BatchReader, p: { account: string; bmapId: number }): Promise<{ tx: TxRequest; key: OwnedKey }> {
  const key = await session.nextMintKey(reader, p.account);
  return { tx: txs.claimBmap(session.cfg.collection, p.bmapId, key.fingerprint), key };
}

/**
 * Founder claim of `slot` with key 0 of the session in the slot's founder context. The proof is
 * checked locally against founderRoot() and the slot must be unclaimed, so a wrong phrase or proof is
 * caught before sending. Anyone may relay the transaction.
 */
export async function prepareFounderClaim(session: Session, reader: BatchReader, p: { slot: number; proof: readonly string[] }): Promise<{ tx: TxRequest; key: Hex }> {
  await session.sameContext(reader, founderContext(session.where, p.slot), "founderContext", [BigInt(p.slot)]);
  const key = founderKey(session.seed, session.where, p.slot);
  const [root, claimed, reserve] = await readAll(reader, [col(session.cfg, "founderRoot"), col(session.cfg, "founderClaimed", [BigInt(p.slot)]), col(session.cfg, "founderReserve")]);
  if (BigInt(p.slot) >= wordInt(reserve!, 0) || flag(claimed!)) throw new CoreError("REVERT", "This founder slot is out of range or already claimed.", { reason: "slot" });
  if (!merkleVerify(founderLeaf(p.slot, key), p.proof, word(root!, 0))) throw new CoreError("REVERT", "The founder proof does not match this phrase and slot.", { reason: "proof" });
  return { tx: txs.claimFounder(session.cfg.collection, p.slot, key, p.proof), key };
}

/** Buy a listed piece for the session's next key in the piece context, at exactly the listed price. */
export async function prepareBuy(session: Session, reader: BatchReader, id: number): Promise<{ tx: TxRequest; key: Hex; price: bigint }> {
  const fresh = await session.readPiece(reader, id);
  if (!fresh || !fresh.listing) throw new CoreError("NOT_LISTED", "This piece is no longer for sale.");
  const key = (await session.nextPieceKey(reader, id)).fingerprint;
  await assertReceivable(reader, session.cfg, id, key);
  return { tx: txs.buy(session.cfg.collection, id, key, fresh.listing.price), key, price: fresh.listing.price };
}

/** Bid `amount` for the session's next key. A dead standing bid sets no bar, otherwise +5% and strictly more. */
export async function prepareBid(session: Session, reader: BatchReader, id: number, amount: bigint): Promise<{ tx: TxRequest; key: Hex }> {
  const now = await session.readPiece(reader, id);
  if (!now) throw new CoreError("NO_PIECE", "This piece does not exist.");
  assertBidAmount(amount, now.bid?.amount ?? 0n, now.bid?.acceptable ?? false);
  const key = (await session.nextPieceKey(reader, id)).fingerprint;
  await assertReceivable(reader, session.cfg, id, key);
  return { tx: txs.bid(session.cfg.collection, id, key, amount), key };
}

/** the id of the piece created by a mint or claim, from the receipt's Minted log; null if absent */
export function mintedIdFromLogs(cfg: CoreConfig, logs: readonly { address: string; topics: readonly string[] }[]): number | null {
  const log = logs.find((l) => l.address.toLowerCase() === cfg.collection && l.topics[0] === TOPICS.minted);
  return log && log.topics[1] ? Number(BigInt(log.topics[1])) : null;
}

/**
 * Can `account` withdraw its standing bid now? The contract allows it after BID_LOCK, or at once when
 * the bid is dead (its key can no longer receive the piece). `now` is chain time in seconds. The old
 * page asked the contract by simulating withdrawBid; this is the same rule, computed locally.
 */
export function canWithdrawBid(bid: { bidder: string; time: bigint; acceptable: boolean } | null, account: string, now: number | bigint): boolean {
  if (!bid || bid.bidder.toLowerCase() !== normalizeAddress(account)) return false;
  return BigInt(now) >= bid.time + BID_LOCK || !bid.acceptable;
}

export const prepareWithdrawBid = (cfg: CoreConfig, id: number): TxRequest => txs.withdrawBid(cfg.collection, id);
export const prepareWithdraw = (cfg: CoreConfig): TxRequest => txs.withdraw(cfg.collection);
