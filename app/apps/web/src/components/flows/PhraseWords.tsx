"use client";
// The 24-word grid, in the familiar wallet-restore shape: numbered fields, suggestions from the
// BIP-39 English list after two letters, Space / Enter / Tab completes and moves on, a paste in any
// field fills all 24 whatever the separators, live per-word validation, and a show/hide toggle.
// The words live only in this component's state; nothing is logged or stored.
import { useId, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { isValidPhrase, normalizePhrase, wordlist } from "@core";

const N = 24;
let LIST: readonly string[] | null = null;
let SET: Set<string> | null = null;
const words = () => (LIST ??= wordlist());
const known = (w: string) => (SET ??= new Set(words())).has(w);
const matches = (prefix: string, max = 6) => {
  if (prefix.length < 2) return [];
  const out: string[] = [];
  for (const w of words()) { if (w.startsWith(prefix)) { out.push(w); if (out.length === max) break; } }
  return out;
};
// hidden words: CSS masking where supported (no password-manager prompts), password fields elsewhere
const canMask = () => typeof CSS !== "undefined" && CSS.supports("-webkit-text-security", "disc");
const clean = (v: string) => v.normalize("NFKD").toLowerCase().replace(/[^a-z]/g, "");

/** lines like "1. word", "1) word", "word, word", one per line or not: the words, in order */
function splitPasted(text: string): string[] {
  return normalizePhrase(text.replace(/\b\d+\s*[.):-]?/g, " "));
}

export function PhraseEntry({ onPhrase, submitLabel = "Use this phrase" }: { onPhrase: (phrase: string) => string | null | void; submitLabel?: string }) {
  const [w, setW] = useState<string[]>(() => Array(N).fill(""));
  const [show, setShow] = useState(true);
  const [active, setActive] = useState<number | null>(null);
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const id = useId();

  const focus = (i: number) => { const el = refs.current[Math.min(i, N - 1)]; el?.focus(); el?.select(); };
  const set = (i: number, v: string) => { setSubmitErr(null); setW((a) => a.map((x, j) => (j === i ? v : x))); };

  // a word is wrong when it is complete (not the field being typed in) and not in the list,
  // or when it is being typed and no word starts with it
  const bad = (i: number) => { const v = w[i]!; return !!v && !known(v) && (i !== active || !matches(v, 1).length); };
  const firstBad = w.findIndex((_, i) => bad(i));
  const filled = w.every((x) => x && known(x));
  const checksumOk = filled && isValidPhrase(w.join(" "));
  const sugg = useMemo(() => (active !== null && w[active] ? matches(w[active]!).filter((m) => m !== w[active]) : []), [active, w]);

  const complete = (i: number) => {
    const v = w[i]!;
    if (!v || known(v)) return;
    const m = matches(v, 2);
    if (m.length === 1) set(i, m[0]!);
  };
  const onKey = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === " " || e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) {
      complete(i);
      if (e.key === "Enter" && i === N - 1) { e.preventDefault(); submit(); return; }
      if (e.key !== "Tab") { e.preventDefault(); focus(i + 1); }
    } else if (e.key === "Backspace" && !w[i] && i > 0) {
      e.preventDefault(); focus(i - 1);
    }
  };
  const onPaste = (i: number, e: ClipboardEvent<HTMLInputElement>) => {
    const list = splitPasted(e.clipboardData.getData("text"));
    if (list.length < 2) return; // a single word: let the field take it
    e.preventDefault();
    const start = list.length >= N ? 0 : i;
    setW((a) => a.map((x, j) => (j >= start && j - start < list.length ? list[j - start]! : x)));
    setShow(false);
    setSubmitErr(null);
    setTimeout(() => focus(Math.min(start + list.length, N - 1)), 0);
  };
  const submit = () => {
    if (!checksumOk) return;
    const r = onPhrase(w.join(" "));
    if (typeof r === "string") setSubmitErr(r);
    else setW(Array(N).fill(""));
  };

  let msg: string | null = null;
  if (firstBad >= 0) msg = `Word ${firstBad + 1}, “${w[firstBad]}”, isn’t in the list.`;
  else if (filled && !checksumOk) msg = "The words are valid but the order or one word is wrong.";

  return (
    <form className="phrase-entry" autoComplete="off" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <p className="reassure">Your phrase never leaves this page. It is checked on your device and is never sent to our servers.</p>
      <div className="wgrid-head">
        <span className="field-label" id={`${id}-l`}>Your 24 words. You can paste the whole phrase into any field.</span>
        <button type="button" className="btn sm plain" aria-pressed={show} onClick={() => setShow((s) => !s)}>{show ? "Hide words" : "Show words"}</button>
      </div>
      <ol className="wgrid" aria-labelledby={`${id}-l`}>
        {w.map((v, i) => (
          <li key={i} className={bad(i) ? "bad" : v && known(v) ? "good" : undefined}>
            <label htmlFor={`${id}-${i}`}>{i + 1}</label>
            <input
              id={`${id}-${i}`} ref={(el) => { refs.current[i] = el; }}
              type={show || canMask() ? "text" : "password"} className={show ? undefined : "masked"} value={v}
              autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} inputMode="text" enterKeyHint={i === N - 1 ? "done" : "next"}
              data-1p-ignore="" data-lpignore="true" data-form-type="other"
              aria-invalid={bad(i) || undefined}
              aria-describedby={bad(i) ? `${id}-msg` : undefined}
              onFocus={() => setActive(i)} onBlur={() => { complete(i); setActive((a) => (a === i ? null : a)); }}
              onChange={(e) => {
                const raw = e.target.value;
                if (/[^A-Za-z]/.test(raw.trim()) && splitPasted(raw).length > 1) { // a paste the browser delivered as input
                  const list = splitPasted(raw);
                  const start = list.length >= N ? 0 : i;
                  setW((a) => a.map((x, j) => (j >= start && j - start < list.length ? list[j - start]! : x)));
                  setShow(false);
                  return;
                }
                set(i, clean(raw));
              }}
              onKeyDown={(e) => onKey(i, e)} onPaste={(e) => onPaste(i, e)}
            />
          </li>
        ))}
      </ol>
      <div className="wsugg" aria-live="polite">
        {sugg.length && active !== null ? sugg.map((m) => (
          <button key={m} type="button" className="chip" onMouseDown={(e) => e.preventDefault()} onClick={() => { set(active, m); focus(active + 1); }}>{m}</button>
        )) : null}
      </div>
      <p id={`${id}-msg`} className={msg || submitErr ? "warn" : "soft small"} role={msg || submitErr ? "alert" : undefined}>
        {submitErr ?? msg ?? (filled ? "All 24 words check out." : `${w.filter((x) => x && known(x)).length} of 24 words`)}
      </p>
      <div className="row-btns start">
        <button type="submit" className="btn" disabled={!checksumOk}>{submitLabel}</button>
        <button type="button" className="btn plain" onClick={() => { setW(Array(N).fill("")); setSubmitErr(null); focus(0); }}>Clear</button>
      </div>
    </form>
  );
}

/** a created phrase, shown in the same numbered grid, with a copy button (words joined by single spaces) */
export function PhraseShow({ phrase }: { phrase: string }) {
  const list = phrase.split(" ");
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  return (
    <div className="phrase-show">
      <ol className="wgrid read">
        {list.map((x, i) => <li key={i}><span className="n" aria-hidden="true">{i + 1}</span><span className="w">{x}</span></li>)}
      </ol>
      <div className="row-btns start">
        <button type="button" className="btn sm plain" onClick={async () => {
          try { await navigator.clipboard.writeText(list.join(" ")); setCopied("ok"); } catch { setCopied("fail"); }
          setTimeout(() => setCopied(null), 4000);
        }}>Copy</button>
        <span className="small soft" role="status">{copied === "ok" ? "Copied. Paper is still the safest place for it." : copied === "fail" ? "This browser refused to copy. Write the words down instead." : ""}</span>
      </div>
    </div>
  );
}
