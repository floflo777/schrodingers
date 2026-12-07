"use client";
import Link from "next/link";
import { TYPES } from "@/lib/catalog";
import { TYPE_ART } from "@/lib/art";
import { num } from "@/lib/format";
import { useTraits } from "@/lib/queries";

// weights over 10,000 (packages/art catalog): 4000 -> "1 in 2.5", 9 -> "1 in 1,111"
function odds(weight: number): string {
  const r = 10_000 / weight;
  return `1 in ${r < 10 ? r.toFixed(1).replace(/\.0$/, "") : num(Math.round(r))}`;
}

export function TypesGrid() {
  const { data } = useTraits();
  return (
    <div className="types">
      {TYPES.map((t) => (
        <Link key={t.key} href={`/explore?type=${t.key}`} className={`type${t.rare ? " rare" : ""}`}>
          <img className="px" src={TYPE_ART[t.key]} alt={`${/^[aeiou]/i.test(t.label) ? "An" : "A"} ${t.label.toLowerCase()} cat`} width={24} height={24} />
          <div className="cap">
            {/* the type is drawn from the seed with these odds; the count is not capped, so show odds, not a target */}
            <div><b>{t.label}</b></div>
            <span className="odds" title="Chance for each cat at mint">{odds(t.target)}</span>
            <small>{data ? `${num(data.counts.type[t.key] ?? 0)} minted` : " "}</small>
          </div>
        </Link>
      ))}
    </div>
  );
}
