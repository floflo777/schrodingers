"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { parseAbi } from "viem";
import { CONFIG, isDeployed } from "@/config";
import { eth } from "@/lib/format";
import { publicClient } from "@/lib/rpc";
import { useWallet } from "@/lib/wallet";

const abi = parseAbi(["function pendingWithdrawals(address) view returns (uint256)", "function withdraw()"]);

/** sales proceeds and refunded bids wait in the contract until the address withdraws them */
export function PendingWithdrawal() {
  const w = useWallet();
  const qc = useQueryClient();
  const [status, setStatus] = useState<string | null>(null);
  const { data: amount } = useQuery({
    queryKey: ["pending", w.account],
    enabled: isDeployed && !!w.account,
    queryFn: () => publicClient().readContract({ address: CONFIG.COLLECTION, abi, functionName: "pendingWithdrawals", args: [w.account!] }),
    refetchInterval: 30_000,
  });

  async function withdraw() {
    const c = w.client();
    if (!c || !w.account) return;
    try {
      setStatus("Confirm in your wallet…");
      const hash = await c.writeContract({ address: CONFIG.COLLECTION, abi, functionName: "withdraw", account: w.account, chain: c.chain });
      setStatus("Sent. Waiting for the block…");
      await publicClient().waitForTransactionReceipt({ hash, checkReplacement: false });
      setStatus("Withdrawn.");
      qc.invalidateQueries({ queryKey: ["pending"] });
    } catch (e) {
      setStatus((e as { shortMessage?: string }).shortMessage ?? "The withdrawal failed.");
    }
  }

  return (
    <div className="box">
      <span className="label">Proceeds to withdraw</span>
      {!isDeployed ? (
        <p className="soft small">Sale proceeds and outbid offers wait in the contract for the address that receives them. Once the contract is live, connect that wallet to see and withdraw them here.</p>
      ) : !w.account ? (
        <p className="soft small">Connect the wallet that receives your sale proceeds or made offers to see what it can withdraw.</p>
      ) : (
        <>
          <p className="stat-v">{amount === undefined ? "…" : eth(amount)}</p>
          <button type="button" className="btn wide" disabled={!amount || w.wrongChain} onClick={withdraw}>Withdraw</button>
          {status ? <p className="small" role="status">{status}</p> : null}
        </>
      )}
    </div>
  );
}
