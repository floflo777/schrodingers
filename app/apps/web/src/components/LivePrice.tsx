"use client";
import Link from "next/link";
import { useNow } from "@/lib/now";
import { PACE_TEXT, priceView } from "@/lib/pricing";
import { clock, eth, ethFixed } from "@/lib/format";
import { useStats } from "@/lib/queries";

/** next mint price (recomputed every second from the API's price state), pace and time left */
export function LivePrice({ cta = true }: { cta?: boolean }) {
  const { data: s } = useStats();
  const now = useNow();
  const v = s && now > 0 ? priceView(s, now) : null;
  const open = v?.phase === "open";

  let line: React.ReactNode = " ";
  if (v?.phase === "upcoming") line = <>Opens in <b>{clock(v.opensIn)}</b></>;
  else if (v?.phase === "closed") line = "The public mint is closed. Cats now trade on the market.";
  else if (v?.phase === "soldout") line = "Sold out. Cats now trade on the market.";
  else if (v) line = <>Closes in <b>{clock(v.closesIn)}</b> · then <b>{eth(v.afterNext)}</b></>;

  return (
    <div className="pricecard">
      <span className="pc-head">
        <span className="label" id="price-label">{v && !open && v.phase !== "upcoming" ? "Mint" : "Next mint price"}</span>
        {v && open ? <span className={`pace pace-${v.pace}`} title={PACE_TEXT[v.pace].hint(v.mintsAhead)}><i aria-hidden="true" />{PACE_TEXT[v.pace].label}<span className="sr-only">: {PACE_TEXT[v.pace].hint(v.mintsAhead)}</span></span> : !v ? <span className="pace ghost" aria-hidden="true"><i />Behind schedule</span> : null}
      </span>
      <span className="price" aria-labelledby="price-label">
        {!v ? <span className="soft">…</span> : open || v.phase === "upcoming" ? <>{ethFixed(v.price)} <small>ETH</small></> : <span className="ended">{v.phase === "soldout" ? "Sold out" : "Closed"}</span>}
      </span>
      <span className="meta">{line}</span>
      {cta ? <Link className="btn shadow" href={open || v?.phase === "upcoming" || !v ? "/mint" : "/explore"}>{open || !v ? "Mint a cat" : v.phase === "upcoming" ? "Get ready" : "Go to the market"}</Link> : null}
    </div>
  );
}
