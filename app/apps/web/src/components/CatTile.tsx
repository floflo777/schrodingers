import Link from "next/link";
import type { CatSummary } from "@shared/api";
import { catImage } from "@/lib/art";
import { TYPE_LABEL } from "@/lib/catalog";
import { eth } from "@/lib/format";
import { catAlt } from "@/lib/alt";

/** one cat in a grid or feed; `sub` is a secondary line (rank, mint price, time) */
export function CatTile({ cat, sub, price, fresh }: { cat: CatSummary; sub?: string; price?: string | null; fresh?: boolean }) {
  const rare = cat.type === "zombie" || cat.type === "alien" || cat.type === "schrodinger";
  const shown = price !== undefined ? price : cat.listing ? eth(cat.listing.price) : null;
  return (
    <Link className={`tile${rare ? " rare" : ""}${fresh ? " fresh" : ""}`} href={`/cat?id=${cat.id}`} prefetch={false}>
      <div className="art"><img className="px" src={catImage(cat)} alt={catAlt(cat)} width={24} height={24} loading="lazy" decoding="async" /></div>
      <div className="cap">
        <b>#{cat.id}</b>
        {sub ? <span className="sub">{sub}</span> : null}
        {shown ? <span className="p">{shown}</span> : <span className="p none">{rare ? TYPE_LABEL[cat.type] : <span aria-label="Not listed">—</span>}</span>}
      </div>
    </Link>
  );
}
