"use client";
import { useState } from "react";
import { parseAbi, zeroAddress } from "viem";
import { CONFIG, isDeployed } from "@/config";
import { eth } from "@/lib/format";
import { publicClient, punksAbi } from "@/lib/rpc";
import { useStats } from "@/lib/queries";
import { useWallet } from "@/lib/wallet";
import { PunkImg } from "./PunkImg";

const vaultAbi = parseAbi(["function buy(uint256 punkIndex, uint256 maxPrice)"]);

interface Offer { index: number; forSale: boolean; price: bigint; onlySellTo: string; owner: string }

/** anyone can make the vault buy a punk on public sale, and earns 0.1 ETH for it */
export function PunkChecker() {
  const { data: s } = useStats();
  const w = useWallet();
  const [input, setInput] = useState("");
  const [offer, setOffer] = useState<Offer | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function check(e: React.FormEvent) {
    e.preventDefault();
    const index = Number(input);
    if (!/^\d{1,4}$/.test(input.trim()) || index > 9999) { setStatus("A punk number goes from 0 to 9999."); setOffer(null); return; }
    setBusy(true); setStatus(null);
    try {
      const c = publicClient();
      const [sale, owner] = await Promise.all([
        c.readContract({ address: CONFIG.PUNKS, abi: punksAbi, functionName: "punksOfferedForSale", args: [BigInt(index)] }),
        c.readContract({ address: CONFIG.PUNKS, abi: punksAbi, functionName: "punkIndexToAddress", args: [BigInt(index)] }),
      ]);
      setOffer({ index, forSale: sale[0], price: sale[3], onlySellTo: sale[4], owner });
    } catch {
      setStatus("The chain could not be read. Try again in a moment."); setOffer(null);
    } finally { setBusy(false); }
  }

  const spendable = s ? BigInt(s.vault.spendable) : null;
  let verdict = "";
  let canBuy = false;
  if (offer) {
    if (isDeployed && offer.owner.toLowerCase() === CONFIG.VAULT.toLowerCase()) verdict = "The vault already holds this punk, forever.";
    else if (!offer.forSale) verdict = "This punk is not for sale.";
    else if (offer.onlySellTo !== zeroAddress) verdict = "This punk is offered to one buyer only, so the vault cannot buy it.";
    else if (spendable !== null && offer.price + CONFIG.PUNK_REWARD > spendable)
      verdict = `For sale at ${eth(offer.price)}. The vault needs ${eth(offer.price + CONFIG.PUNK_REWARD - spendable)} more spendable, reward included.`;
    else { verdict = `For sale at ${eth(offer.price)}, and the vault can afford it.`; canBuy = true; }
  }

  async function buy() {
    const c = w.client();
    if (!offer || !c || !w.account) return;
    try {
      setStatus("Confirm in your wallet…");
      const hash = await c.writeContract({ address: CONFIG.VAULT, abi: vaultAbi, functionName: "buy", args: [BigInt(offer.index), offer.price], account: w.account, chain: c.chain });
      setStatus("Sent. Waiting for the block…");
      await publicClient().waitForTransactionReceipt({ hash, checkReplacement: false });
      setStatus(`Punk #${offer.index} is in the vault for good. Your 0.1 ETH reward is in your wallet.`);
    } catch (e) { setStatus((e as { shortMessage?: string }).shortMessage ?? "The purchase failed."); }
  }

  return (
    <div className="box checker">
      <form className="row-btns start" onSubmit={check}>
        <label className="sr-only" htmlFor="punk-index">Punk number</label>
        <input id="punk-index" type="text" inputMode="numeric" autoComplete="off" placeholder="Punk number" value={input} onChange={(e) => setInput(e.target.value)} />
        <button type="submit" className="btn plain" disabled={busy}>{busy ? "Reading…" : "Check this punk"}</button>
      </form>
      {offer ? (
        <div className="checked">
          <div className="punk sm"><div className="art"><PunkImg index={offer.index} /></div></div>
          <div>
            <p><b>Punk #{offer.index}</b></p>
            <p>{verdict}</p>
            {canBuy ? (
              isDeployed ? (
                <button type="button" className="btn" disabled={!w.account || w.wrongChain} onClick={buy}>{w.account ? "Buy it for the vault" : "Connect a wallet to buy it"}</button>
              ) : <p className="soft small">Buying opens when the vault is deployed.</p>
            ) : null}
          </div>
        </div>
      ) : null}
      {status ? <p className="small" role="status">{status}</p> : null}
    </div>
  );
}
