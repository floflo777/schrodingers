import type { Stats } from "@shared/api";
import { CONFIG } from "@/config";

// Counted over the whole collection of 10,000: every cat minted so far (public mint, free BMAP
// claims, founder claims), the cats kept aside (BMAP free claims not made yet, founder reserve not
// claimed yet) and what the public mint can still produce.

export interface SupplyView {
  max: number;
  minted: number;         // all cats that exist
  kept: number;           // BMAP + founder slots not claimed yet
  bmapLeft: number;
  founderLeft: number;
  openLeft: number;       // still mintable by the public
  left: number;           // max - minted
}

export function supplyView(s: Stats | undefined): SupplyView {
  const max = s?.maxSupply ?? CONFIG.MAX_SUPPLY;
  const bmapLeft = Math.max(0, (s?.reserved.bmap ?? CONFIG.RESERVED.bmap) - (s?.minted.bmap ?? 0));
  const founderLeft = Math.max(0, (s?.reserved.founder ?? CONFIG.RESERVED.founder) - (s?.minted.founder ?? 0));
  const minted = s?.minted.total ?? 0;
  const publicSupply = s?.publicSupply ?? max - bmapLeft - founderLeft;
  const openLeft = Math.max(0, publicSupply - (s?.minted.public ?? 0));
  return { max, minted, kept: bmapLeft + founderLeft, bmapLeft, founderLeft, openLeft, left: Math.max(0, max - minted) };
}
