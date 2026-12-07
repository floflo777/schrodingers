"use client";
// A gift to the punk vault: a plain ETH transfer to the vault contract. The vault has no way out,
// so whatever it receives can only ever pay for a punk (and the 0.1 ETH of whoever triggers the
// purchase). Nothing is given in return, which the box says before the wallet is asked.
// What the vault holds beyond the price of a punk stays locked for good, so the form is only shown
// while a gift can still help: not once the vault can afford the punk, and not after it bought one.
import { useId, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { formatEth, parseEth } from "@core";
import { CONFIG, isDeployed } from "@/config";
import { usePhrase } from "@/core/runtime";
import { useStats } from "@/lib/queries";
import { useRunner, WalletGate } from "./flows/MarketFlows";
import { PunkCard } from "./PunkImg";
import { useVaultGoal, VaultGoal } from "./VaultGoal";

const DEFAULT = "0.01";
const PRESETS = ["0.005", "0.01", "0.05"];
const MAX = 10n ** 18n;   // a typing slip is refused here

export function VaultGift() {
  const { send } = usePhrase();
  const { data: s } = useStats();
  const goal = useVaultGoal();
  const qc = useQueryClient();
  const r = useRunner();
  const id = useId();
  const [amount, setAmount] = useState(DEFAULT);
  if (!isDeployed) return null;

  const punks = s?.vault.punks ?? [];
  if (punks.length) {
    return (
      <div className="box">
        <div className="goal">
          <PunkCard index={punks[punks.length - 1]!} />
          <div>
            <p><b>The vault bought punk #{punks[punks.length - 1]}.</b> It stays there forever. Thank you to everyone who added to it.</p>
            <p className="small soft">Nothing more is needed: anything sent now would stay locked.</p>
          </div>
        </div>
        {r.view}
      </div>
    );
  }
  if (goal && !goal.missing) {
    return (
      <div className="box">
        <VaultGoal goal={goal} />
        <p><b>The vault has enough for punk #{goal.punk}.</b> {goal.spendableNow ? <>Anyone can <a href="#buy-title">trigger the purchase below</a> and receives 0.1 ETH for it.</> : <>Its last deposits become spendable within the hour; anyone can then <a href="#buy-title">trigger the purchase below</a>.</>}</p>
        <p className="small soft">Nothing more is needed: anything sent now would stay locked.</p>
        {r.view}
      </div>
    );
  }
  return (
    <div className="box">
      {goal ? <VaultGoal goal={goal} /> : null}
      <p>The mint is over, so the vault no longer fills by itself. Anyone can add to it.</p>
      <p className="small soft">This is a gift: nothing in return, no refund, even if no punk is ever bought. The punk stays in the vault forever.</p>
      <WalletGate>
        <form className="market-form" onSubmit={(e) => {
          e.preventDefault();
          void r.run(async (st) => {
            let wei: bigint;
            try { wei = parseEth(amount); } catch { throw new Error("Type an amount in ETH, for example 0.01."); }
            if (wei === 0n) throw new Error("Type an amount above zero.");
            if (wei > MAX) throw new Error("This form sends 1 ETH at most, to protect you from a typing slip.");
            await send({ to: CONFIG.VAULT, data: "0x", value: wei }, st);
            for (const ms of [0, 4000, 12000]) setTimeout(() => qc.invalidateQueries({ queryKey: ["stats"] }), ms);
            return `Thank you. ${formatEth(wei)} went to the vault and becomes spendable over the next hour.`;
          });
        }}>
          <label className="field-label" htmlFor={id}>Amount in ETH</label>
          <input id={id} type="text" inputMode="decimal" autoComplete="off" className="mono" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <div className="row-btns start">
            {PRESETS.map((p) => <button key={p} type="button" className="btn sm plain" aria-pressed={amount === p} onClick={() => setAmount(p)}>{p} ETH</button>)}
          </div>
          <button type="submit" className="btn shadow wide" disabled={r.busy}>{r.busy ? "Working…" : "Give to the vault"}</button>
          {r.view}
        </form>
      </WalletGate>
    </div>
  );
}
