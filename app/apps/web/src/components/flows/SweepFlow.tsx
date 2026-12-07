"use client";
// Buy several listed cats in one transaction through the Sweeper contract. Each cat goes to a fresh key
// of the phrase in its own receiving context, prices are read from the chain just before sending, and a
// cat sold or repriced in the meantime is skipped by the contract, which refunds what was not spent.
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { encodeFunctionData, type Hex } from "viem";
import { assertReceivable, readPieceStates } from "@core";
import type { CatSummary } from "@shared/api";
import { CONFIG } from "@/config";
import { coreConfig, reader, usePhrase } from "@/core/runtime";
import { eth } from "@/lib/format";
import { PhraseGate } from "./PhraseGate";
import { useRunner, WalletGate } from "./MarketFlows";

const SWEEP_ABI = [{
  type: "function", name: "sweep", stateMutability: "payable", outputs: [],
  inputs: [{ name: "ids", type: "uint256[]" }, { name: "keys", type: "bytes32[]" }, { name: "prices", type: "uint256[]" }],
}] as const;
const MAX = 30;

export function Sweep({ cats }: { cats: CatSummary[] }) {
  return (
    <PhraseGate>
      <WalletGate>
        <SweepPanel cats={cats} />
      </WalletGate>
    </PhraseGate>
  );
}

function SweepPanel({ cats }: { cats: CatSummary[] }) {
  const { session, watch, send } = usePhrase();
  const qc = useQueryClient();
  const r = useRunner();
  const listed = useMemo(() => cats.filter((c) => c.listing).sort((a, b) => (BigInt(a.listing!.price) < BigInt(b.listing!.price) ? -1 : 1)).slice(0, MAX), [cats]);
  const [n, setN] = useState(() => Math.min(5, listed.length));
  const pick = listed.slice(0, n);
  const total = pick.reduce((s, c) => s + BigInt(c.listing!.price), 0n);

  if (!listed.length) return <p>No cat matching your filters is for sale right now.</p>;
  if (r.done) return <div className="market-form">{r.view}</div>;
  return (
    <div className="market-form">
      <p>Buys the cheapest cats for sale among the ones you are looking at, in a single transaction. Each one moves to a fresh key of your phrase. If a cat is sold or repriced before your transaction lands, it is skipped and its price comes back to you.</p>
      <label className="field-label" htmlFor="sweep-n">How many cats <span className="soft">(up to {listed.length})</span></label>
      <input id="sweep-n" type="range" min={1} max={listed.length} value={n} onChange={(e) => setN(Number(e.target.value))} disabled={r.busy} />
      <p><b className="num">{n} {n === 1 ? "cat" : "cats"}</b> for <b className="num">{eth(total)}</b> in total, from {eth(pick[0]!.listing!.price)} to {eth(pick[n - 1]!.listing!.price)} each.</p>
      <button type="button" className="btn shadow wide" disabled={r.busy || n < 1} onClick={() => r.run(async (st) => {
        st("Reading the listings on chain…");
        const ids = pick.map((c) => c.id);
        const states = await readPieceStates(reader(), coreConfig, ids);
        const live = ids.map((id, i) => ({ id, price: states[i]?.listing?.price ?? 0n })).filter((x) => x.price > 0n);
        if (!live.length) throw new Error("These cats are no longer for sale.");
        st("Preparing a fresh key for each cat…");
        const keys: Hex[] = [];
        for (const x of live) {
          const key = (await session!.nextPieceKey(reader(), x.id)).fingerprint;
          await assertReceivable(reader(), coreConfig, x.id, key);
          keys.push(key);
        }
        const value = live.reduce((s, x) => s + x.price, 0n);
        const data = encodeFunctionData({ abi: SWEEP_ABI, functionName: "sweep", args: [live.map((x) => BigInt(x.id)), keys, live.map((x) => x.price)] });
        await send({ to: CONFIG.SWEEPER, data, value, gas: 80_000n + 90_000n * BigInt(live.length) }, st);
        st("Checking which cats are yours…");
        const after = await readPieceStates(reader(), coreConfig, live.map((x) => x.id));
        const got = live.filter((x, i) => after[i]?.key.toLowerCase() === keys[i]!.toLowerCase()).map((x) => x.id);
        for (const id of got) watch?.add(id);
        for (const ms of [0, 4000, 12000]) setTimeout(() => { for (const k of ["cats", "activity", "stats"]) qc.invalidateQueries({ queryKey: [k] }); }, ms);
        const missed = live.length - got.length;
        return `${got.length} ${got.length === 1 ? "cat is" : "cats are"} yours: ${got.map((id) => `#${id}`).join(", ")}.${missed ? ` ${missed} sold to someone else first, their price came back to you.` : ""} See them in My cats.`;
      })}>{r.busy ? "Working…" : `Buy ${n} ${n === 1 ? "cat" : "cats"}`}</button>
      {r.view}
    </div>
  );
}
