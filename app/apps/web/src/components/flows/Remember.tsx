"use client";
// Remember the phrase on this device (passkey, or plainly after an explicit warning), unlock it, and
// the small locked / unlocked control in the header.
import { useEffect, useId, useRef, useState } from "react";
import { errorText, usePhrase } from "@/core/runtime";
import { NoPrf, prfHint, webauthnAvailable } from "@/core/remember";
import { Modal, type ModalHandle } from "../Modal";

const PAPER = "Keep your 24 words on paper all the same: they are the only backup if this device is lost or its data is cleared.";

/** "Unlock with passkey" (or "Use the remembered phrase"), shown when nothing is open */
export function UnlockBox({ onOther }: { onOther?: () => void }) {
  const { remembered, unlock } = usePhrase();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!remembered) return null;
  const go = async () => {
    setBusy(true); setErr(null);
    try { await unlock(); } catch (e) { setErr(e instanceof DOMException && e.name === "NotAllowedError" ? "The passkey was not used. Try again, or type your 24 words." : errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <div className="unlock">
      <p>This device remembers your phrase{remembered.kind === "passkey" ? ", protected by a passkey" : ""}.</p>
      <div className="row-btns start">
        <button type="button" className="btn shadow" disabled={busy} onClick={go}>{remembered.kind === "passkey" ? "Unlock with passkey" : "Use the remembered phrase"}</button>
        {onOther ? <button type="button" className="btn plain" onClick={onOther}>Use another phrase</button> : null}
      </div>
      {err ? <p className="warn" role="alert">{err}</p> : null}
    </div>
  );
}

/** the offer made once a phrase is open and this device does not remember it yet */
export function RememberOffer() {
  const { session, remembered, rememberPasskey, rememberPlain } = usePhrase();
  const [hidden, setHidden] = useState(false);
  const [mode, setMode] = useState<"passkey" | "plain" | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const id = useId();

  useEffect(() => {
    let live = true;
    if (!webauthnAvailable()) { setMode("plain"); return; }
    prfHint().then((h) => { if (live) setMode(h === false ? "plain" : "passkey"); });
    return () => { live = false; };
  }, []);

  if (!session || hidden || mode === null) return null;
  if (done) return <p className="ok small" role="status">This device now remembers your phrase. {PAPER}</p>;
  if (remembered?.tag === session.tag) return null;
  const replaces = remembered ? <p className="small soft">This replaces the phrase this device remembers now.</p> : null;

  const passkey = async () => {
    setBusy(true); setMsg(null);
    try { await rememberPasskey(); setDone(true); }
    catch (e) {
      if (e instanceof NoPrf) { setMode("plain"); setMsg("This browser or passkey cannot protect the phrase. You can still remember it on this device, less safely, below."); }
      else setMsg(e instanceof DOMException && e.name === "NotAllowedError" ? "No passkey was made. Nothing was stored." : errorText(e));
    } finally { setBusy(false); }
  };

  return (
    <div className="remember">
      <p><b>Remember on this device?</b> One phrase holds all your cats, so you only need it here once.</p>
      {mode === "passkey" ? (
        <>
          <p className="small">Next time, unlock with Face ID, your fingerprint or your device PIN instead of typing 24 words. The phrase is stored encrypted on this device, and only your passkey can open it.</p>
          {replaces}
          <div className="row-btns start">
            <button type="button" className="btn" disabled={busy} onClick={passkey}>Remember on this device</button>
            <button type="button" className="btn plain" onClick={() => setHidden(true)}>Not now</button>
          </div>
        </>
      ) : (
        <>
          {msg ? <p className="small">{msg}</p> : <p className="small">This browser cannot protect the phrase with a passkey.</p>}
          <label className="check warn-check">
            <input id={id} type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>I understand that the phrase is then stored unprotected in this browser, and that anyone using this browser profile could move my cats.</span>
          </label>
          {replaces}
          <div className="row-btns start">
            <button type="button" className="btn plain" disabled={!ack} onClick={() => { try { rememberPlain(); setDone(true); } catch (e) { setMsg(errorText(e)); } }}>Remember on this device (less safe)</button>
            <button type="button" className="btn plain" onClick={() => setHidden(true)}>Not now</button>
          </div>
        </>
      )}
      {mode === "passkey" && msg ? <p className="warn" role="alert">{msg}</p> : null}
    </div>
  );
}

/** header: Locked / Unlocked, with Lock, Unlock and Forget this device */
export function LockState() {
  const { session, remembered, forget, forgetDevice } = usePhrase();
  const dlg = useRef<ModalHandle>(null);
  const [gone, setGone] = useState(false);
  if (!session && !remembered && !gone) return null;
  const unlocked = !!session;
  return (
    <>
      <button type="button" className={`btn sm plain lockstate${unlocked ? " on" : ""}`} aria-haspopup="dialog" onClick={() => { setGone(false); dlg.current?.open(); }}>
        <i aria-hidden="true" />{unlocked ? "Unlocked" : "Locked"}
      </button>
      <Modal ref={dlg} title={unlocked ? "Your phrase is unlocked" : gone ? "Forgotten" : "Your phrase is locked"}>
        {gone ? (
          <p>This device no longer remembers your phrase. {PAPER}</p>
        ) : unlocked ? (
          <>
            <p>Your phrase is open in this tab, in memory only. Lock it when you are done: {remembered?.tag === session!.tag ? "you can unlock it again here." : "you will need your 24 words again."}</p>
            <div className="row-btns start"><button type="button" className="btn" onClick={() => { forget(); dlg.current?.close(); }}>Lock</button></div>
          </>
        ) : (
          <>
            <UnlockBoxInline onDone={() => dlg.current?.close()} />
          </>
        )}
        {!gone && remembered ? (
          <div className="forget-device">
            <p className="small">&ldquo;Forget this device&rdquo; deletes the stored phrase from this browser. {PAPER}</p>
            <button type="button" className="btn sm plain" onClick={() => { forgetDevice(); setGone(true); }}>Forget this device</button>
          </div>
        ) : null}
      </Modal>
    </>
  );
}

function UnlockBoxInline({ onDone }: { onDone: () => void }) {
  const { session } = usePhrase();
  useEffect(() => { if (session) onDone(); }, [session, onDone]);
  return <UnlockBox />;
}
