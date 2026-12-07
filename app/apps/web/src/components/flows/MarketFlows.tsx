"use client";
// Market actions on one cat, end to end: buy and bid (plain transactions paid by the wallet, for the
// buyer's next key), withdraw a bid, and the holder's signed actions (list or change price, take off
// sale, accept the bid, give with a receiving code). Every transaction is simulated before the wallet
// is asked (runtime.send); every signed action goes through core's signAction, which re-reads the
// piece, refuses a key that already signed something else, and asks the user to confirm first.
import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  assertBidAmount, buildAcceptAction, buildCancelAction, buildGiveAction, buildListAction, canWithdrawBid, createMulticallReader,
  formatEth, parseEth, pendingAction, prepareBid, prepareBuy, prepareWithdrawBid, readPieceStates, receiveCode, resendPrepare, signAction,
  type Prepare, type SignConfirmation,
} from "@core";
import type { CatDetail } from "@shared/api";
import { CONFIG } from "@/config";
import { coreConfig, errorText, journal, reader, usePhrase } from "@/core/runtime";
import { eth } from "@/lib/format";
import { useNow } from "@/lib/now";
import { useWallet } from "@/lib/wallet";
import { WalletButton } from "../WalletButton";
import { PhraseGate } from "./PhraseGate";

/** the piece as the chain sees it now (listing, standing bid with its time), refreshed with the page */
export function useChainPiece(id: number) {
  return useQuery({ queryKey: ["piece", id], queryFn: async () => (await readPieceStates(reader(), coreConfig, [id]))[0] ?? null, refetchInterval: 15_000 });
}

/** refresh what a market action changed: now, then again once the indexer has followed */
function useRefresh(id: number) {
  const qc = useQueryClient();
  return () => {
    for (const ms of [0, 4000, 12000]) setTimeout(() => { for (const k of [["piece", id], ["holder", id], ["cat", id], ["cats"], ["activity"], ["stats"]]) qc.invalidateQueries({ queryKey: k }); }, ms);
  };
}

export function useRunner() {
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: (status: (s: string) => void) => Promise<string | null>) => {
    setBusy(true); setError(null); setDone(null); setStatus("Preparing…");
    try { const msg = await fn(setStatus); setDone(msg); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); setStatus(null); }
  };
  const view = (
    <>
      {status ? <p role="status">{status}</p> : null}
      {error ? <p className="warn" role="alert">{error}</p> : null}
      {done ? <p className="ok" role="status">{done}</p> : null}
    </>
  );
  const fail = (t: string) => { setDone(null); setError(t); };
  return { run, busy, view, done, fail };
}

/** wallet gate: connected and on the collection's chain */
export function WalletGate({ children }: { children: React.ReactNode }) {
  const w = useWallet();
  if (!w.account) return <div className="row-btns start"><span>Connect the wallet that will pay.</span> <WalletButton /></div>;
  if (w.wrongChain) return <div className="row-btns start"><span className="warn">Your wallet is on another network.</span><button type="button" className="btn plain" onClick={() => w.switchChain()}>Switch to Ethereum</button></div>;
  return <>{children}</>;
}

// ───────────────────────── buy and bid ─────────────────────────

export function BuyBid({ cat, action }: { cat: CatDetail; action: "buy" | "bid" | "offer" }) {
  return (
    <PhraseGate>
      <WalletGate>
        <BuyBidPanel cat={cat} action={action} />
      </WalletGate>
    </PhraseGate>
  );
}

function BuyBidPanel({ cat, action }: { cat: CatDetail; action: "buy" | "bid" | "offer" }) {
  const { session, watch, send } = usePhrase();
  const { data: piece } = useChainPiece(cat.id);
  const refresh = useRefresh(cat.id);
  const r = useRunner();
  const id = useId();
  const standing = piece?.bid && piece.bid.acceptable ? piece.bid.amount : 0n;
  const min = standing ? (standing * 105n + 99n) / 100n + 1n : 0n;
  const [amount, setAmount] = useState("");
  useEffect(() => { if (!amount && min) setAmount(formatEth(min, true).replace(/ ETH$/, "")); }, [min, amount]);

  if (action === "buy") {
    if (r.done) return <div className="market-form">{r.view}</div>;
    if (piece && !piece.listing) return <p>This cat is no longer for sale.</p>;
    return (
      <div className="market-form">
        <p>You pay <b className="num">{piece?.listing ? eth(piece.listing.price) : eth(cat.listing?.price ?? "0")}</b> and the cat moves to a fresh key of your phrase.</p>
        <button type="button" className="btn shadow wide" disabled={r.busy || !!r.done} onClick={() => r.run(async (st) => {
          const p = await prepareBuy(session!, reader(), cat.id);
          await send(p.tx, st);
          watch?.add(cat.id);
          refresh();
          return `Cat #${cat.id} is yours. It is now held by your phrase.`;
        })}>{r.busy ? "Working…" : "Buy"}</button>
        {r.view}
      </div>
    );
  }
  return (
    <form className="market-form" onSubmit={(e) => {
      e.preventDefault();
      void r.run(async (st) => {
        let wei: bigint;
        try { wei = parseEth(amount); } catch { throw new Error("Type an amount in ETH, for example 0.05."); }
        assertBidAmount(wei, piece?.bid?.amount ?? 0n, piece?.bid?.acceptable ?? false);
        const p = await prepareBid(session!, reader(), cat.id, wei);
        await send(p.tx, st);
        watch?.add(cat.id);
        refresh();
        return `Your offer of ${formatEth(wei)} is in place. If it is accepted, the cat moves to your phrase.`;
      });
    }}>
      <p>Your offer is held by the contract. If the holder accepts it, the cat moves to a fresh key of your phrase. You can withdraw it after an hour, and an outbid offer is refunded to you.</p>
      <label className="field-label" htmlFor={id}>Amount in ETH{min ? <span className="soft"> (at least {formatEth(min, true)})</span> : null}</label>
      <input id={id} type="text" inputMode="decimal" autoComplete="off" className="mono" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <button type="submit" className="btn shadow wide" disabled={r.busy || !!r.done}>{r.busy ? "Working…" : "Place the offer"}</button>
      {r.view}
    </form>
  );
}

/** "withdraw my bid", shown to the bidder's wallet when the contract allows it */
export function WithdrawBid({ id }: { id: number }) {
  const w = useWallet();
  const { send } = usePhrase();
  const { data: piece } = useChainPiece(id);
  const now = useNow();
  const refresh = useRefresh(id);
  const r = useRunner();
  const bid = piece?.bid ?? null;
  if (!w.account || !bid || bid.bidder.toLowerCase() !== w.account.toLowerCase()) return r.done ? <>{r.view}</> : null;
  const can = canWithdrawBid(bid, w.account, now || Math.floor(Date.now() / 1000)); // useNow() is already in seconds
  return (
    <div className="withdraw-bid">
      <button type="button" className="btn plain" disabled={!can || r.busy} onClick={() => r.run(async (st) => {
        await send(prepareWithdrawBid(coreConfig, id), st); refresh(); return "Your offer was withdrawn and refunded.";
      })}>Withdraw my offer</button>
      {!can ? <span className="small soft"> Possible one hour after it was placed.</span> : null}
      {r.view}
    </div>
  );
}

// ───────────────────────── the holder's signed actions ─────────────────────────

export function HolderPanel({ cat }: { cat: CatDetail }) {
  const { session } = usePhrase();
  return (
    <details className="box holder" open={!!session || undefined}>
      <summary>Own this cat, or about to receive it?</summary>
      <PhraseGate allowCreate={false}>
        <HolderActions cat={cat} />
      </PhraseGate>
    </details>
  );
}

type Pending = { c: SignConfirmation; resolve: (ok: boolean) => void };

function HolderActions({ cat }: { cat: CatDetail }) {
  const { session, watch, send } = usePhrase();
  const w = useWallet();
  const refresh = useRefresh(cat.id);
  const r = useRunner();
  const ids = useId();
  const holder = useQuery({
    queryKey: ["holder", cat.id, session?.tag],
    queryFn: async () => (session ? await session.readPiece(reader(), cat.id) : null),
    enabled: !!session,
  });
  const [mode, setMode] = useState<"list" | "give" | null>(null);
  const [price, setPrice] = useState("");
  const [code, setCode] = useState("");
  const [recv, setRecv] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [ack, setAck] = useState(false);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  if (!session) return null;
  if (holder.isLoading) return <p role="status">Checking whether this phrase holds the cat…</p>;
  const piece = holder.data;

  // signed action: sign (after the user confirmed), then any wallet relays it with no value
  const signed = (prepare: Prepare, doneText: string) => r.run(async (st) => {
    const wr = w.active ? createMulticallReader({ request: w.active.provider.request.bind(w.active.provider) as never, chainId: CONFIG.CHAIN_ID, multicall: CONFIG.MULTICALL }) : null;
    st("Checking the cat on chain…");
    const res = await signAction({
      session, journal: journal(), reader: reader(), walletReader: wr, id: cat.id, prepare,
      confirm: (c) => new Promise<boolean>((resolve) => { setAck(false); setPending({ c, resolve }); }),
      isCurrent: () => sessionRef.current === session,
    });
    setPending(null);
    if (res.status === "cancelled") return null;
    await send(res.tx, st);
    watch?.add(cat.id);
    setMode(null);
    refresh();
    return doneText;
  });

  if (pending) {
    const answer = (ok: boolean) => { pending.resolve(ok); setPending(null); };
    return (
      <div className="confirm" role="alertdialog" aria-labelledby={`${ids}-ct`}>
        <p id={`${ids}-ct`}><b>Sign this with your phrase?</b></p>
        <p>{pending.c.action.text}</p>
        <p className="small soft">Each key of your phrase signs only once: after this, the cat moves to your next key.</p>
        {pending.c.fresh ? (
          <label className="check warn-check">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>{pending.c.journalAvailable
              ? "This phrase was not created on this device, so it cannot tell whether this cat's key already signed elsewhere. I never acted on this cat from another device, or I imported that device's journal."
              : "This browser cannot keep a journal. I will not act on this cat from another device before this action is on chain."}</span>
          </label>
        ) : null}
        <div className="row-btns start">
          <button type="button" className="btn" disabled={pending.c.fresh && !ack} onClick={() => answer(true)}>Sign and send</button>
          <button type="button" className="btn plain" onClick={() => answer(false)}>Cancel</button>
        </div>
      </div>
    );
  }

  if (!piece || !piece.own) {
    // not held by this phrase: offer a receiving code, so the holder can give it here
    return (
      <div>
        <p>This phrase does not hold cat #{cat.id}. To receive it as a gift, send the holder a receiving code made by your phrase.</p>
        <button type="button" className="btn plain" onClick={async () => {
          try {
            const k = await session.nextPieceKey(reader(), cat.id);
            setRecv(receiveCode({ chainId: coreConfig.chainId, collection: coreConfig.collection, id: cat.id, key: k.fingerprint }));
            watch?.add(cat.id);
          } catch (e) { setRecv(null); r.fail(errorText(e)); }
        }}>Make a receiving code</button>
        {recv ? <><p className="small">Send this code to the holder. It names a key of your phrase and reveals nothing else.</p><textarea readOnly className="mono small code" value={recv} aria-label="Receiving code" /></> : null}
        {r.view}
      </div>
    );
  }

  const listed = piece.listing;
  const bid = piece.bid && piece.bid.acceptable ? piece.bid : null;
  // a signature made on this device that never reached the chain (wallet cancelled, transaction failed):
  // the key can only ever send that same action, so it is the one thing offered until it is on chain
  const waiting = pendingAction(journal().get(piece.own.fingerprint));
  if (waiting) {
    return (
      <div className="holder-actions">
        <p><b>Your phrase holds this cat, and one action is waiting.</b></p>
        <p>You already signed this from this device, but it never reached the chain, usually because the wallet confirmation was cancelled or the transaction failed:</p>
        <p className="note">{waiting.text}</p>
        <p className="small soft">Nothing is broken. For safety, each key of your phrase signs only one thing, so this cat can only send that action. Once it is on chain, the cat moves to your next key and you can do anything again.</p>
        <WalletGate>
          <button type="button" className="btn shadow" disabled={r.busy} onClick={() => signed(resendPrepare(coreConfig), "Done. The signed action is on chain.")}>Send it now</button>
        </WalletGate>
        {r.view}
      </div>
    );
  }
  return (
    <div className="holder-actions">
      <p><b>Your phrase holds this cat.</b>{listed ? <> It is listed for <b className="num">{formatEth(listed.price)}</b>.</> : null}</p>
      <WalletGate>
        <div className="row-btns start">
          <button type="button" className="btn plain" disabled={r.busy} onClick={() => setMode(mode === "list" ? null : "list")}>{listed ? "Change the price" : "List for sale"}</button>
          {listed ? <button type="button" className="btn plain" disabled={r.busy} onClick={() => signed((p) => buildCancelAction(session, reader(), p), `Cat #${cat.id} is off sale.`)}>Take off sale</button> : null}
          {bid ? <button type="button" className="btn plain" disabled={r.busy} onClick={() => signed((p) => buildAcceptAction(session, reader(), p, { minPrice: bid.amount, payee: w.account!, now: Math.floor(Date.now() / 1000) }), `Sold for ${formatEth(bid.amount)}. The proceeds wait for you in the contract: withdraw them from My cats.`)}>Accept the offer of {formatEth(bid.amount)}</button> : null}
          <button type="button" className="btn plain" disabled={r.busy} onClick={() => setMode(mode === "give" ? null : "give")}>Give</button>
        </div>
        {mode === "list" ? (
          <form className="market-form" onSubmit={(e) => {
            e.preventDefault();
            let wei: bigint;
            try { wei = parseEth(price); } catch { r.fail("Type a price in ETH, for example 0.5."); return; }
            void signed((p) => buildListAction(session, reader(), p, { price: wei, payee: w.account! }), `Cat #${cat.id} is listed for ${formatEth(wei)}.`);
          }}>
            <label className="field-label" htmlFor={`${ids}-price`}>Price in ETH</label>
            <input id={`${ids}-price`} type="text" inputMode="decimal" autoComplete="off" className="mono" value={price} onChange={(e) => setPrice(e.target.value)} />
            <p className="small soft">The proceeds of a sale go to {w.account ? <span className="mono">{w.account.slice(0, 8)}…</span> : "your wallet"}, through the contract.</p>
            <button type="submit" className="btn" disabled={r.busy}>Sign the listing</button>
          </form>
        ) : null}
        {mode === "give" ? (
          <form className="market-form" onSubmit={(e) => { e.preventDefault(); void signed((p) => buildGiveAction(session, reader(), p, code.trim()), `Cat #${cat.id} was given.`); }}>
            <label className="field-label" htmlFor={`${ids}-code`}>The recipient&rsquo;s receiving code</label>
            <textarea id={`${ids}-code`} className="mono small code" autoComplete="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} />
            <p className="small soft">The recipient makes this code on this page with their own phrase. A gift is final.</p>
            <button type="submit" className="btn" disabled={r.busy || !code.trim()}>Sign the gift</button>
          </form>
        ) : null}
      </WalletGate>
      {r.view}
    </div>
  );
}
