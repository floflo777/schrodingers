"use client";
import { useId, useState } from "react";
import { exportJournal, importJournal } from "@core";
import { errorText, journal } from "@/core/runtime";

/** backup and restore of the signing journal (no secret in it) */
export function JournalTools() {
  const [text, setText] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const id = useId();
  return (
    <div className="box">
      <label className="field-label" htmlFor={id}>Journal</label>
      <textarea id={id} className="mono small" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row-btns start">
        <button type="button" className="btn plain" onClick={() => { setText(JSON.stringify(exportJournal(journal()))); setStatus("This device's journal is shown above. Copy it somewhere safe."); }}>Show this journal</button>
        <button type="button" className="btn plain" disabled={!text.trim()} onClick={() => {
          try { const r = importJournal(journal(), text); setStatus(`${r.added} entries added${r.conflicts ? `, ${r.conflicts} conflicting entries kept as they were` : ""}.`); }
          catch (e) { setStatus(errorText(e)); }
        }}>Import a pasted journal</button>
      </div>
      {status ? <p className="small" role="status">{status}</p> : null}
    </div>
  );
}
