"use client";
import { CONFIG } from "@/config";
import { eth } from "@/lib/format";
import { usePunkFloor, useStats } from "@/lib/queries";
import { PunkCard } from "./PunkImg";

export interface VaultGoalView {
  punk: number;
  price: bigint;
  need: bigint;        // the punk's price plus the 0.1 ETH paid to whoever triggers the purchase
  balance: bigint;
  missing: bigint;     // 0 once the balance covers `need`
  spendableNow: boolean;
}

/** how far the vault is from the cheapest punk it could buy; null while unknown or when no punk is on public sale */
export function useVaultGoal(): VaultGoalView | null {
  const { data: s } = useStats();
  const { data: f } = usePunkFloor();
  if (!s || !f || f.punk === null || f.price === null) return null;
  const price = BigInt(f.price), need = price + CONFIG.PUNK_REWARD, balance = BigInt(s.vault.balance);
  return { punk: f.punk, price, need, balance, missing: need > balance ? need - balance : 0n, spendableNow: BigInt(s.vault.spendable) >= need };
}

/** the punk and the vault's balance against its price, reward included */
export function VaultGoal({ goal: g }: { goal: VaultGoalView }) {
  const filled = Number((g.balance > g.need ? g.need : g.balance) * 1000n / g.need);
  const punkMark = Number(g.price * 1000n / g.need);
  return (
    <div className="goal">
      <PunkCard index={g.punk} />
      <div className="supply">
        <div className="supply-top">
          <span><strong>{eth(g.balance)}</strong> <span className="soft">of {eth(g.need)}</span></span>
          <span className="soft small">{g.missing ? `${eth(g.missing)} to go` : g.spendableNow ? "Enough to buy it now" : "Enough, spendable within the hour"}</span>
        </div>
        <svg className="bar" viewBox="0 0 1000 22" preserveAspectRatio="none" role="img"
          aria-label={`${eth(g.balance)} in the vault, of ${eth(g.need)} needed: ${eth(g.price)} for punk ${g.punk} and ${eth(CONFIG.PUNK_REWARD)} for whoever triggers the purchase`}>
          <rect x="0" y="0" height="22" width={filled} fill="#638596" />
          <rect x={punkMark} y="0" height="22" width="2" fill="#151318" />
        </svg>
        <p className="small soft">The cheapest punk on public sale, at {eth(g.price)}. The target adds the {eth(CONFIG.PUNK_REWARD)} paid to whoever triggers the purchase, and moves with sellers&rsquo; prices.</p>
      </div>
    </div>
  );
}
