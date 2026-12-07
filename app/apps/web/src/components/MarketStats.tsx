"use client";
import { eth, num } from "@/lib/format";
import { useStats } from "@/lib/queries";

export function MarketStats() {
  const { data: s } = useStats();
  const m = s?.market;
  return (
    <div className="stats four market">
      <div className="stat"><span className="label">Floor</span><span className="v">{m ? eth(m.floor) : "…"}</span></div>
      <div className="stat"><span className="label">Listed</span><span className="v">{m ? num(m.listed) : "…"}</span></div>
      <div className="stat"><span className="label">Volume</span><span className="v">{m ? eth(m.volume) : "…"}</span></div>
      <div className="stat"><span className="label">Sales, 24h</span><span className="v">{m ? <>{num(m.sales24h)} <small>· {eth(m.volume24h)}</small></> : "…"}</span></div>
    </div>
  );
}
