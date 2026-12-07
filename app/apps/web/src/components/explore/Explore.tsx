"use client";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { CatSummary } from "@shared/api";
import { useCats } from "@/lib/queries";
import { ago, eth, num } from "@/lib/format";
import { CatTile } from "@/components/CatTile";
import { MarketStats } from "@/components/MarketStats";
import { Modal, type ModalHandle } from "@/components/Modal";
import { VirtualGrid } from "./VirtualGrid";
import { FilterPanel, optionLabel } from "./FilterPanel";
import { Sweep } from "@/components/flows/SweepFlow";
import { GROUPS, SORTS, emptySel, facetCounts, matches, readParams, sortCats, writeParams, type FilterState, type Group, type SortKey } from "./filters";

export function Explore() {
  const params = useSearchParams();
  const [f, setF] = useState<FilterState>(() => readParams(new URLSearchParams(params.toString())));
  const { data, isError, refetch } = useCats();
  const sheet = useRef<ModalHandle>(null);
  const sweepBox = useRef<ModalHandle>(null);
  const [sweeping, setSweeping] = useState(0);
  const [wide, setWide] = useState(true);
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 60.01rem)");
    const mq2 = window.matchMedia("(max-width: 30rem)");
    const on = () => { setWide(mq.matches); setNarrow(mq2.matches); };
    on(); mq.addEventListener("change", on); mq2.addEventListener("change", on);
    return () => { mq.removeEventListener("change", on); mq2.removeEventListener("change", on); };
  }, []);

  // keep the URL shareable without adding history entries
  useEffect(() => {
    const q = writeParams(f);
    if (q !== window.location.search) window.history.replaceState(null, "", window.location.pathname + q);
  }, [f]);

  const toggle = useCallback((g: Group, v: string) => setF((s) => {
    const sel = { ...s.sel, [g]: new Set(s.sel[g]) };
    if (sel[g].has(v)) sel[g].delete(v); else sel[g].add(v);
    return { ...s, sel };
  }), []);
  const clear = () => setF((s) => ({ ...s, sel: emptySel(), listed: false }));

  const deferred = useDeferredValue(f);
  const cats = data?.cats;
  const counts = useMemo(() => facetCounts(cats ?? [], deferred), [cats, deferred]);
  const shown = useMemo(() => sortCats((cats ?? []).filter((c) => matches(c, deferred)), deferred.sort), [cats, deferred]);

  const active = GROUPS.flatMap((g) => [...f.sel[g]].map((v) => [g, v] as const));
  const sub = (c: CatSummary) =>
    f.sort === "sale-recent" && c.lastSale ? `sold ${eth(c.lastSale.price, false)}` :
    f.sort === "listed-recent" && c.lastSale ? `last ${eth(c.lastSale.price, false)}` :
    `rank ${num(c.rank)}`;

  return (
    <>
      <MarketStats />
      <Modal ref={sweepBox} title="Sweep the cheapest cats">
        {sweeping ? <Sweep key={sweeping} cats={shown} /> : null}
      </Modal>
      <div className="explore">
        <aside className="sidebar" aria-label="Filters">
          {wide && cats ? <FilterPanel f={f} counts={counts} toggle={toggle} /> : null}
        </aside>
        <div>
          <div className="toolbar">
            <span className="count" aria-live="polite">{cats ? `${num(shown.length)} ${shown.length === 1 ? "cat" : "cats"}` : "Loading…"}</span>
            <button type="button" className="btn plain filters-btn" onClick={() => sheet.current?.open()}>
              Filters{active.length ? ` (${active.length})` : ""}
            </button>
            <label className="toggle">
              <input type="checkbox" className="sr-only" checked={f.listed} onChange={(e) => setF((s) => ({ ...s, listed: e.target.checked }))} />
              Listed<span className="hide-xs"> only</span>
            </label>
            <button type="button" className="btn plain" disabled={!cats || !shown.some((c) => c.listing)} onClick={() => { setSweeping((k) => k + 1); sweepBox.current?.open(); }}>Sweep</button>
            <label className="sr-only" htmlFor="sort">Sort by</label>
            <select id="sort" value={f.sort} onChange={(e) => setF((s) => ({ ...s, sort: e.target.value as SortKey }))}>
              {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </div>

          {active.length || f.listed ? (
            <div className="chips" aria-label="Active filters">
              {f.listed ? <button type="button" className="chip" onClick={() => setF((s) => ({ ...s, listed: false }))} aria-label="Remove filter: listed only">Listed only ✕</button> : null}
              {active.map(([g, v]) => (
                <button key={g + v} type="button" className="chip" onClick={() => toggle(g, v)} aria-label={`Remove filter: ${optionLabel(g, v)}`}>
                  {optionLabel(g, v)} ✕
                </button>
              ))}
              <button type="button" className="chip clear" onClick={clear}>Clear all</button>
            </div>
          ) : null}

          {isError ? (
            <div className="empty"><p>The collection could not be loaded.</p><button type="button" className="btn" onClick={() => refetch()}>Try again</button></div>
          ) : !cats ? (
            <div className="grid-skeleton skeleton" aria-busy="true" />
          ) : shown.length === 0 ? (
            <div className="empty"><p>No cat matches these filters.</p><button type="button" className="btn plain" onClick={clear}>Clear filters</button></div>
          ) : (
            <VirtualGrid items={shown} keyOf={(c) => c.id} label="Cats" minCell={wide ? 150 : narrow ? 100 : 130} gap={wide ? 14 : 10} captionRem={2.85}
              render={(c) => <CatTile cat={c} sub={sub(c)} />} />
          )}
          {cats && data ? <p className="soft small updated">Updated {ago(data.updatedAt)} · block {num(data.block)}</p> : null}
        </div>
      </div>

      <Modal ref={sheet} title="Filters" className="sheet">
        <div className="sheet-body">
          {!wide ? <FilterPanel f={f} counts={counts} toggle={toggle} /> : null}
        </div>
        <div className="sheet-foot row-btns">
          <button type="button" className="btn plain" onClick={clear}>Clear</button>
          <button type="button" className="btn" onClick={() => sheet.current?.close()}>Show {num(shown.length)} cats</button>
        </div>
      </Modal>
    </>
  );
}
