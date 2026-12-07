"use client";
// Create a phrase (show the 24 words, check three of them) or type an existing one. Shared by the
// mint and "my cats" pages; the session lives in PhraseProvider, so it survives navigation in the tab.
import { useId, useState, type ReactNode } from "react";
import { checkVerifyWords, generatePhrase, pickVerifyPositions } from "@core";
import { PhraseEntry, PhraseShow } from "./PhraseWords";
import { RememberOffer, UnlockBox } from "./Remember";
import { errorText, usePhrase } from "@/core/runtime";
import { COPY } from "@/copy";

type Step = { k: "start" } | { k: "show"; phrase: string; wrote: boolean } | { k: "verify"; phrase: string; positions: number[] };

export function PhraseGate({ children, allowCreate = true }: { children: ReactNode; allowCreate?: boolean }) {
  const { session, open, forget, remembered } = usePhrase();
  const [other, setOther] = useState(false);
  const [step, setStep] = useState<Step>({ k: "start" });
  const [answers, setAnswers] = useState<string[]>(["", "", ""]);
  const [err, setErr] = useState<string | null>(null);
  const id = useId();

  if (session) {
    return (
      <>
        <div className="phrase-on">
          <span>Your phrase is unlocked in this tab <span className="mono soft small">({session.tag.slice(2, 10)})</span></span>
          <button type="button" className="btn sm plain" onClick={() => { forget(); setStep({ k: "start" }); setOther(false); }}>{remembered?.tag === session.tag ? "Lock" : "Forget the phrase"}</button>
        </div>
        <RememberOffer />
        {children}
      </>
    );
  }

  const useTyped = (p: string): string | null => {
    try { open(p, false); return null; } catch (e) { return errorText(e); }
  };

  if (step.k === "show") {
    return (
      <div className="box">
        <p><b>Your phrase.</b> Copy these 24 words on paper, in order, and keep them somewhere safe. Nobody can recover them for you: if you lose them your cats are lost, and anyone who reads them can take your cats.</p>
        <PhraseShow phrase={step.phrase} />
        <label className="check"><input type="checkbox" checked={step.wrote} onChange={(e) => setStep({ ...step, wrote: e.target.checked })} /> I copied the 24 words on paper.</label>
        <div className="row-btns start">
          <button type="button" className="btn" disabled={!step.wrote} onClick={() => { setAnswers(["", "", ""]); setStep({ k: "verify", phrase: step.phrase, positions: pickVerifyPositions() }); }}>Continue</button>
          <button type="button" className="btn plain" onClick={() => setStep({ k: "start" })}>Cancel</button>
        </div>
      </div>
    );
  }

  if (step.k === "verify") {
    return (
      <form className="box" onSubmit={(e) => {
        e.preventDefault(); setErr(null);
        try { checkVerifyWords(step.phrase, step.positions, answers); open(step.phrase, true); setStep({ k: "start" }); }
        catch (x) { setErr(errorText(x)); }
      }}>
        <p>To check your copy, type the words asked.</p>
        <div className="verify">
          {step.positions.map((p, k) => (
            <div key={p}>
              <label className="field-label" htmlFor={`${id}-v${k}`}>Word {p + 1}</label>
              <input id={`${id}-v${k}`} type="text" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                value={answers[k]} onChange={(e) => setAnswers((a) => a.map((x, j) => (j === k ? e.target.value : x)))} />
            </div>
          ))}
        </div>
        {err ? <p className="warn" role="alert">{err}</p> : null}
        <div className="row-btns start">
          <button type="submit" className="btn">Check</button>
          <button type="button" className="btn plain" onClick={() => setStep({ k: "show", phrase: step.phrase, wrote: true })}>See the words again</button>
        </div>
      </form>
    );
  }

  if (remembered && !other) {
    return <div className="box"><UnlockBox onOther={() => setOther(true)} /></div>;
  }

  return (
    <div className="box">
      {allowCreate ? (
        <>
          <p>To mint you need a phrase: 24 words that hold all your cats. You make it once; every mint after that uses its next key automatically, whatever wallet pays. If you already have one, use it.</p>
          <div className="row-btns start"><button type="button" className="btn" onClick={() => setStep({ k: "show", phrase: generatePhrase(), wrote: false })}>Create a new phrase</button></div>
        </>
      ) : null}
      {allowCreate ? (
        <details className="have">
          <summary>I already have a phrase</summary>
          <PhraseEntry onPhrase={useTyped} />
        </details>
      ) : <PhraseEntry onPhrase={useTyped} />}
      <p className="small soft">{COPY.phraseWarning}</p>
    </div>
  );
}
