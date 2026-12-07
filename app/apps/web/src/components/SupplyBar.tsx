"use client";
import { num } from "@/lib/format";
import { useStats } from "@/lib/queries";
import { supplyView } from "@/lib/supply";

/** the whole collection: cats minted, then what is open to the public mint, then the slots kept for BMAP holders and the founder */
export function SupplyBar() {
  const { data: s } = useStats();
  const v = supplyView(s);
  const w = (x: number) => `${(100 * x) / v.max}%`;
  return (
    <div className="supply">
      <div className="supply-top">
        <span><strong>{s ? num(v.minted) : "…"}</strong> <span className="soft">of {num(v.max)} cats minted</span></span>
        <span className="soft small">{s ? `${num(v.left)} left` : " "}</span>
      </div>
      <svg className="bar" viewBox="0 0 1000 22" preserveAspectRatio="none" role="img"
        aria-label={`${num(v.minted)} minted, ${v.openLeft ? `${num(v.openLeft)} open to mint, ` : ""}${num(v.kept)} kept for BMAP holders and the founder, out of ${num(v.max)}`}>
        <defs>
          <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="#151318" /><rect width="3" height="6" fill="#3b3742" />
          </pattern>
        </defs>
        {s ? <>
          <rect x="0" y="0" height="22" width={w(v.minted)} fill="#638596" />
          <rect x={w(v.minted)} y="0" height="22" width="2" fill="#151318" />
          <rect x={w(v.max - v.kept)} y="0" height="22" width={w(v.kept)} fill="url(#hatch)" />
        </> : null}
      </svg>
      <ul className="legend">
        <li><i className="k-pub" aria-hidden="true" />Minted {s ? num(v.minted) : "…"}</li>
        {!s || v.openLeft ? <li><i className="k-left" aria-hidden="true" />Open to mint {s ? num(v.openLeft) : "…"}</li> : null}
        <li><i className="k-res" aria-hidden="true" />Kept for BMAP holders and the founder {s ? num(v.kept) : "…"}</li>
      </ul>
    </div>
  );
}
