"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { claimableBmapIds, mintedIdFromLogs, prepareClaimBmap, prepareMint } from "@core";
import { CONFIG } from "@/config";
import { coreConfig, errorText, reader, usePhrase } from "@/core/runtime";
import { eth } from "@/lib/format";
import { useWallet } from "@/lib/wallet";
import { useQueryClient } from "@tanstack/react-query";
import { WalletButton } from "../WalletButton";
import { PhraseGate } from "./PhraseGate";

const MINT_GAS = 260_000n;

export function MintFlow() {
  return (
    <PhraseGate>
      <MintPanel />
    </PhraseGate>
  );
}

function MintPanel() {
  const { session, watch, send } = usePhrase();
  const w = useWallet();
  const qc = useQueryClient();
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [minted, setMinted] = useState<number[]>([]);
  const [bmap, setBmap] = useState<number[] | null>(null);

  // free claims for BuyMeAPunk holders (read only when a wallet is connected)
  useEffect(() => {
    setBmap(null);
    if (!w.account || w.wrongChain) return;
    let live = true;
    claimableBmapIds(reader(), coreConfig, w.account, CONFIG.BMAP_MAX_ID).then((ids) => { if (live) setBmap(ids); }).catch(() => { if (live) setBmap([]); });
    return () => { live = false; };
  }, [w.account, w.wrongChain]);

  async function run(kind: "mint" | "bmap", bmapId?: number) {
    if (!session || !w.account) return;
    setBusy(true); setError(null); setStatus("Preparing…");
    try {
      watch?.addMintAccount(w.account); // remember the account before sending, so the cat is always found
      const p = kind === "mint"
        ? await prepareMint(session, reader(), { account: w.account, marginPercent: CONFIG.MINT_MARGIN_PCT })
        : await prepareClaimBmap(session, reader(), { account: w.account, bmapId: bmapId! });
      if (kind === "mint" && "price" in p) {
        // The margin must not eat the wallet: when value + worst-case gas comes close to the balance, wallets
        // either refuse or switch to a paid gas-relay service. Shrink the margin to what the balance allows,
        // keeping at least 5% above the price; below that, say so instead of sending a doomed transaction.
        const price = (p as { price: bigint }).price;
        // read through the wallet's own provider: the site's RPC filter only serves the collection's contracts
        const c = w.client();
        const q = await Promise.all([
          c?.request({ method: "eth_getBalance", params: [w.account, "latest"] } as never),
          c?.request({ method: "eth_gasPrice" } as never),
        ]).catch(() => null);
        if (q && typeof q[0] === "string" && typeof q[1] === "string") {
          const balance = BigInt(q[0]);
          const gasReserve = MINT_GAS * BigInt(q[1]) * 2n; // wallets pad the fee, keep twice the current gas price
          const room = balance - gasReserve;
          const floor = (price * 105n) / 100n;
          if (room < floor) throw new Error(`This wallet needs about ${eth(floor + gasReserve - balance)} more to mint (price ${eth(price)} plus gas).`);
          if (room < p.tx.value) p.tx = { ...p.tx, value: room };
        }
        setStatus(`Price ${eth(price)}, sending up to ${eth(p.tx.value)} (the excess comes back).`);
      }
      // once the transaction is out, this key is taken even if the receipt is slow or the wait fails
      // a mint uses 179k to 190k gas depending on state that can change before inclusion; a wallet estimate
      // made a block earlier was once too tight, so a fixed roomy limit is sent (unused gas is not charged)
      const { logs } = await send({ ...p.tx, gas: MINT_GAS }, setStatus, () => session.markMintPending(p.key.fingerprint, true));
      const id = mintedIdFromLogs(coreConfig, logs);
      if (id !== null) { watch?.add(id); setMinted((m) => [id, ...m]); }
      setStatus(null);
      if (kind === "bmap") setBmap((b) => (b ?? []).filter((x) => x !== bmapId));
      // the indexer follows the chain a few seconds behind: refresh now and again shortly after
      for (const ms of [0, 4000, 12000]) setTimeout(() => { for (const k of ["stats", "activity", "cats"]) qc.invalidateQueries({ queryKey: [k] }); }, ms);
    } catch (e) {
      setStatus(null); setError(errorText(e));
    } finally { setBusy(false); }
  }

  return (
    <div className="box mint-panel">
      {!w.account ? (
        <div className="row-btns start"><span>Connect the wallet that will pay.</span> <WalletButton /></div>
      ) : w.wrongChain ? (
        <div className="row-btns start"><span className="warn">Your wallet is on another network.</span><button type="button" className="btn plain" onClick={() => w.switchChain()}>Switch to Ethereum</button></div>
      ) : (
        <>
          <button type="button" className="btn shadow wide" disabled={busy} onClick={() => run("mint")}>{busy ? "Working…" : "Mint a cat"}</button>
          <p className="small soft">One cat per transaction. The cat is minted for the next key of your phrase, tied to this wallet&rsquo;s address.</p>
        </>
      )}
      {status ? <p role="status">{status}</p> : null}
      {error ? <p className="warn" role="alert">{error}</p> : null}
      {minted.length ? (
        <div className="minted" role="status">
          {minted.map((id) => <p key={id}><b>Cat #{id} is yours.</b> <Link href={`/cat?id=${id}`}>See it</Link> · <Link href="/my">My cats</Link></p>)}
        </div>
      ) : null}
      {bmap && bmap.length ? (
        <div className="note small">
          <p>BMAP holders: thanks for following the earlier work. Each BMAP gives one free cat. This wallet can claim {bmap.length === 1 ? "one" : bmap.length}.</p>
          <div className="row-btns start">
            {bmap.slice(0, 6).map((b) => <button key={b} type="button" className="btn sm plain" disabled={busy} onClick={() => run("bmap", b)}>Claim with #{b}</button>)}
          </div>
        </div>
      ) : null}
    </div>
  );
}
