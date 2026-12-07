"use client";
import { useRef } from "react";
import { shortHex } from "@/lib/format";
import { useWallet } from "@/lib/wallet";
import { Modal, type ModalHandle } from "./Modal";

export function WalletButton() {
  const w = useWallet();
  const dlg = useRef<ModalHandle>(null);

  const label = w.account ? shortHex(w.account, 6, 4) : "Connect";
  return (
    <>
      <button type="button" className={`btn sm${w.account ? " plain" : ""}`} onClick={() => dlg.current?.open()} aria-haspopup="dialog">
        {w.wrongChain ? <span className="warn" aria-label="Wrong network">●</span> : null}
        <span className="mono-if">{w.account ? <span className="mono">{label}</span> : <>Connect<span className="hide-sm"> wallet</span></>}</span>
      </button>
      <Modal ref={dlg} title={w.account ? "Wallet" : "Connect a wallet"}>
        {w.account ? (
          <>
            <p>Connected with {w.active?.info.name} as <span className="mono">{shortHex(w.account, 8, 6)}</span>.</p>
            {w.wrongChain ? (
              <p className="warn">This wallet is on another network. <button type="button" className="btn sm plain" onClick={() => w.switchChain()}>Switch network</button></p>
            ) : null}
            <p className="soft small">The wallet only pays and relays transactions. Your cats belong to keys from your phrase, so they stay yours whichever wallet you use.</p>
            <div className="row-btns">
              <button type="button" className="btn plain" onClick={() => { w.disconnect(); dlg.current?.close(); }}>Disconnect</button>
              <button type="button" className="btn" onClick={() => dlg.current?.close()}>Done</button>
            </div>
          </>
        ) : (
          <>
            {w.wallets.length ? (
              <ul className="wlist">
                {w.wallets.map((x) => (
                  <li key={x.info.uuid}>
                    <button type="button" className="btn plain" disabled={w.connecting}
                      onClick={async () => { await w.connect(x); dlg.current?.close(); }}>
                      {x.info.icon.startsWith("data:image/") ? <img src={x.info.icon} alt="" width={24} height={24} /> : null}
                      {x.info.name}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No browser wallet found. Install a wallet extension such as MetaMask or Rabby, or open this page in a mobile wallet's browser, then reload.</p>
            )}
            {w.error ? <p className="warn" role="alert">{w.error}</p> : null}
            <p className="soft small">You need a wallet to pay for a mint or a purchase. Browsing, and finding your cats with your phrase, need none.</p>
          </>
        )}
      </Modal>
    </>
  );
}
