"use client";
import { eth, num } from "@/lib/format";
import { useStats } from "@/lib/queries";
import { PunkCard } from "./PunkImg";

export function VaultStats() {
  const { data: s } = useStats();
  return (
    <div className="stats">
      <div className="stat"><span className="label">Balance</span><span className="v">{s ? eth(s.vault.balance) : "…"}</span></div>
      <div className="stat"><span className="label">Spendable now</span><span className="v">{s ? eth(s.vault.spendable) : "…"}</span></div>
      <div className="stat"><span className="label">Punks held forever</span><span className="v">{s ? num(s.vault.punks.length) : "…"}</span></div>
    </div>
  );
}

export function VaultPunks({ limit, compact }: { limit?: number; compact?: boolean }) {
  const { data: s } = useStats();
  if (!s) return (
    <ul className={`punks${compact ? " compact" : ""}`} aria-busy="true" aria-label="Loading the vault">
      <li><div className="punk shell"><div className="art" /><div className="cap">&nbsp;</div></div></li>
    </ul>
  );
  if (!s.vault.punks.length) return <p className="soft">No punk bought yet. The first one is bought as soon as the vault can afford a punk on sale.</p>;
  const punks = [...s.vault.punks].reverse().slice(0, limit);
  return (
    <ul className={`punks${compact ? " compact" : ""}`} aria-label="Punks held by the vault">
      {punks.map((i) => <li key={i}><PunkCard index={i} /></li>)}
    </ul>
  );
}
