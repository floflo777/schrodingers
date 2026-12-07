"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { confirmOwnership, fullScan, matchKeyTags } from "@core";
import { coreConfig, errorText, reader, tick, usePhrase } from "@/core/runtime";
import { useCats } from "@/lib/queries";
import { useCatMap } from "@/lib/useCatMap";
import { useWallet } from "@/lib/wallet";
import { num } from "@/lib/format";
import { CatTile } from "../CatTile";
import { PhraseGate } from "./PhraseGate";

export function MyCatsFlow() {
  return (
    <PhraseGate allowCreate={false}>
      <Finder />
    </PhraseGate>
  );
}

// Per device and per phrase tag (nothing secret): the first 8 hex digits of each cat's owner key the
// last time it was checked and found not to be ours. One fixed-width string, 8 characters per cat id.
const SLOTS = 10000, NONE = "--------";
const tag8 = (t: string) => String(t).toLowerCase().replace(/^0x/, "").slice(0, 8);
function loadSeen(key: string): string | null {
  try { const v = window.localStorage.getItem(key); return v && v.length === SLOTS * 8 ? v : null; } catch { return null; }
}
function saveSeen(key: string, cats: readonly { id: number; keyTag: string }[], mine: ReadonlySet<number>) {
  const slots = new Array<string>(SLOTS).fill(NONE);
  // our own cats are never recorded, so they are checked again at every visit
  for (const c of cats) { const t = tag8(c.keyTag); if (c.id >= 0 && c.id < SLOTS && t.length === 8 && !mine.has(c.id)) slots[c.id] = t; }
  try { window.localStorage.setItem(key, slots.join("")); } catch { /* storage full or disabled: next visit does the whole pass */ }
}
function dropSeen(key: string) { try { window.localStorage.removeItem(key); } catch { /* nothing to drop */ } }

function Finder() {
  const { session, watch } = usePhrase();
  const { data, isError: dataFailed } = useCats();
  const cats = useCatMap();
  const w = useWallet();
  const [mine, setMine] = useState<number[] | null>(null);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const started = useRef(false);

  // One search, three steps: (1) the cats this device remembers for the phrase are re-checked on
  // chain at once; (2) the quick local match on key tags for the mint accounts known here; (3) if that
  // finds nothing, or no account is known (another browser, no wallet), the whole collection is
  // checked on chain. Every found id is remembered for the next visit (watch store, per phrase tag).
  const search = useCallback(async (forceFull: boolean) => {
    if (!session) return;
    abort.current?.abort();
    const ctl = new AbortController(); abort.current = ctl;
    setError(null); setProgress([0, 1]);
    const found = new Set<number>();
    const publish = () => setMine([...found].sort((a, b) => a - b));
    try {
      const seenKey = `pqwots:v1:seen:${coreConfig.chainId}:${coreConfig.collection}:${session.tag}`;
      if (forceFull) dropSeen(seenKey);
      const memory = watch?.load();
      const remembered = memory?.ids ?? [];
      if (remembered.length) {
        setStatus("Checking the cats this device remembers…");
        const pieces = await session.readPieces(reader(), remembered, tick);
        pieces.forEach((p, i) => { if (p?.own) found.add(p.id); else watch?.remove(remembered[i]!); });
        publish();
      }
      const accounts = [...new Set([...(w.account ? [w.account] : []), ...Object.keys(memory?.mints ?? {})])];
      if (!forceFull && data && accounts.length) {
        setStatus("Looking for your cats…");
        const tagged = data.cats.map((c) => ({ id: c.id, keyTag: c.keyTag }));
        // freshly minted cats first: a few derivations per account, shown at once instead of after the
        // long pass over every cat (a holder once thought a new cat was lost while that pass was running)
        const fresh = await matchKeyTags({ session, cats: tagged, mintAccounts: accounts, pieceIds: [], tick, signal: ctl.signal });
        (await confirmOwnership(reader(), coreConfig, fresh)).forEach((o) => found.add(o.id));
        publish();
        // The pass over every cat only looks at cats whose owner key changed since this device last
        // checked them for this phrase: an unchanged key that was not ours is still not ours.
        const seen = forceFull ? null : loadSeen(seenKey);
        const changed = seen ? tagged.filter((c) => seen.substr(c.id * 8, 8) !== tag8(c.keyTag)).map((c) => c.id) : undefined;
        const candidates = await matchKeyTags({
          session, cats: tagged, mintAccounts: [], pieceIds: changed,
          deepIds: remembered, tick, signal: ctl.signal, onProgress: (d, p) => setProgress([d, p]),
        });
        (await confirmOwnership(reader(), coreConfig, candidates)).forEach((o) => found.add(o.id));
        publish();
        saveSeen(seenKey, tagged, found);
      }
      if (forceFull || !accounts.length || !found.size) {
        setStatus("Checking every cat on chain…"); setProgress([0, 1]);
        const ids = await fullScan({ session, reader: reader(), tick, signal: ctl.signal, onProgress: (d, t) => setProgress([d, t]) });
        ids.forEach((id) => found.add(id));
        watch?.markFull();
      }
      found.forEach((id) => watch?.add(id));
      publish();
      setStatus(found.size ? null : "No cat for this phrase. Every cat you mint with one phrase is found here, whatever wallet paid.");
    } catch (e) {
      setStatus(null); if (!ctl.signal.aborted) setError(errorText(e));
    } finally { setProgress(null); }
  }, [session, data, watch, w.account]);

  // search as soon as the phrase is there (the cat list helps the quick step but is not required)
  useEffect(() => {
    if (started.current || !session || (!data && !dataFailed)) return;
    started.current = true;
    void search(false);
  }, [session, data, dataFailed, search]);
  useEffect(() => () => abort.current?.abort(), []);

  const busy = progress !== null;
  return (
    <div className="finder">
      <div className="row-btns start">
        <button type="button" className="btn plain" disabled={busy} onClick={() => void search(true)}>Search again</button>
        {busy ? <button type="button" className="btn plain" onClick={() => abort.current?.abort()}>Stop</button> : null}
      </div>
      {progress ? <progress max={Math.max(1, progress[1])} value={progress[0]} aria-label="Search progress" /> : null}
      {status ? <p role="status">{status}</p> : null}
      {error ? <p className="warn" role="alert">{error}</p> : null}
      {mine && mine.length ? (
        <>
          <p><b>{num(mine.length)} {mine.length === 1 ? "cat" : "cats"}</b> held by this phrase.</p>
          <ul className="teaser mine" aria-label="Your cats">
            {mine.map((id) => {
              const c = cats.get(id);
              return <li key={id}>{c ? <CatTile cat={c} sub={`rank ${num(c.rank)}`} /> : <a className="tile" href={`/cat?id=${id}`}><div className="art" /><div className="cap"><b>#{id}</b></div></a>}</li>;
            })}
          </ul>
          <p className="small soft">Listing, giving and accepting offers from this page are coming next. Your cats are safe meanwhile: only your phrase can move them.</p>
        </>
      ) : null}
    </div>
  );
}
