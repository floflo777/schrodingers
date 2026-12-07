"use client";
// The live bridge to app/packages/core: one in-memory phrase session per tab, the signing journal and
// the device's watch memory (localStorage, nothing secret), a batched chain reader on /rpc, and a
// helper that simulates then sends a transaction through the connected wallet.
// The phrase itself is never stored: Session keeps only the seed, in memory, until forget() or reload.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Session, createJournal, createMulticallReader, createWatchStore, makeConfig, revertError, isCoreError,
  type BatchReader, type CoreConfig, type Journal, type TxRequest, type WatchStore,
} from "@core";
import { CONFIG } from "@/config";
import { publicClient } from "@/lib/rpc";
import { useWallet } from "@/lib/wallet";
import { forgetDevice as dropStored, loadRemembered, rememberPlain, rememberWithPasskey, unlockRemembered, type Remembered } from "./remember";

export const coreConfig: CoreConfig = makeConfig({
  chainId: CONFIG.CHAIN_ID, collection: CONFIG.COLLECTION, vault: CONFIG.VAULT, bmap: CONFIG.BMAP, punks: CONFIG.PUNKS, multicall: CONFIG.MULTICALL,
});

let readerSingleton: BatchReader | null = null;
export function reader(): BatchReader {
  readerSingleton ??= createMulticallReader({
    request: (args) => publicClient().request(args as never) as Promise<unknown>,
    chainId: CONFIG.CHAIN_ID, multicall: CONFIG.MULTICALL, batchSize: 200,
  });
  return readerSingleton;
}

let journalSingleton: Journal | null = null;
export function journal(): Journal {
  journalSingleton ??= createJournal(typeof window !== "undefined" ? window.localStorage : null);
  return journalSingleton;
}

/** yields to the browser between key derivations, so long searches keep the page responsive */
export const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** a readable message for anything core, viem or the wallet throws */
export function errorText(e: unknown): string {
  if (isCoreError(e)) {
    if (e.code === "KEY_ALREADY_SIGNED") return "You already signed another action for this cat on this device, and it never reached the chain. Reload the page: it will offer to send that action, which is the only one this key can sign.";
    if (e.code === "ACTION_STALE") return "The action signed earlier no longer matches this cat (it was sold, or the offer changed). Ask for help before signing anything else with this phrase.";
    return e.message;
  }
  const r = revertError(e);
  if (r) return r.message;
  const any = e as { code?: number; shortMessage?: string; message?: string; cause?: { code?: number } };
  if (any?.code === 4001 || any?.cause?.code === 4001) return "You cancelled in your wallet. Nothing was sent.";
  return any?.shortMessage ?? any?.message ?? "Something went wrong.";
}

interface PhraseState {
  session: Session | null;
  watch: WatchStore | null;
  /** opens a session; createdHere = the phrase was generated and verified on this device */
  open(phrase: string, createdHere: boolean): Session;
  /** "Lock": drop the phrase from memory (what is remembered on the device stays) */
  forget(): void;
  /** what this device remembers, or null */
  remembered: Remembered | null;
  /** unlock the remembered phrase (passkey prompt when protected) */
  unlock(): Promise<void>;
  rememberPasskey(): Promise<void>;
  rememberPlain(): void;
  /** delete what this device remembers (and lock) */
  forgetDevice(): void;
  /** simulate, send through the wallet, wait for the receipt; returns the receipt logs */
  send(tx: TxRequest, onStatus: (s: string) => void, onSent?: (hash: string) => void): Promise<{ hash: `0x${string}`; logs: { address: string; topics: readonly string[] }[] }>;
}

const Ctx = createContext<PhraseState | null>(null);

export function PhraseProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const watchRef = useRef<WatchStore | null>(null);
  const w = useWallet();

  const open = useCallback((phrase: string, createdHere: boolean) => {
    const s = Session.open(phrase, coreConfig, { journal: journal(), createdHere });
    watchRef.current = createWatchStore(window.localStorage, coreConfig, s.tag);
    if (createdHere) watchRef.current.markFull(); // a phrase born here has nothing elsewhere to find
    setSession((old) => { old?.close(); return s; });
    return s;
  }, []);

  const forget = useCallback(() => {
    setSession((old) => { old?.close(); return null; });
    watchRef.current = null;
  }, []);

  const [remembered, setRemembered] = useState<Remembered | null>(null);
  useEffect(() => { setRemembered(loadRemembered()); }, []);
  const unlock = useCallback(async () => {
    const r = loadRemembered();
    if (!r) throw new Error("Nothing is remembered on this device.");
    const s = open(await unlockRemembered(r), false);
    if (s.tag !== r.tag) throw new Error("The remembered data does not match its phrase.");
  }, [open]);
  const rememberPasskey = useCallback(async () => {
    if (!session) throw new Error("Load a phrase first.");
    await rememberWithPasskey(session.seed, session.tag);
    setRemembered(loadRemembered());
  }, [session]);
  const rememberPlainCb = useCallback(() => {
    if (!session) throw new Error("Load a phrase first.");
    rememberPlain(session.seed, session.tag);
    setRemembered(loadRemembered());
  }, [session]);
  const forgetDevice = useCallback(() => { dropStored(); setRemembered(null); forget(); }, [forget]);

  const send = useCallback(async (tx: TxRequest, onStatus: (s: string) => void, onSent?: (hash: string) => void) => {
    const c = w.client();
    if (!c || !w.account) throw new Error("Connect a wallet first.");
    if (w.wrongChain) throw new Error("Switch your wallet to Ethereum mainnet first.");
    const pc = publicClient();
    onStatus("Checking the transaction…");
    await pc.call({ account: w.account, to: tx.to, data: tx.data, value: tx.value }); // throws with the revert reason
    onStatus("Confirm in your wallet…");
    const hash = await c.sendTransaction({ account: w.account, chain: c.chain, to: tx.to, data: tx.data, value: tx.value, ...(tx.gas ? { gas: tx.gas } : {}) });
    onSent?.(hash);
    onStatus("Sent. Waiting for the block…");
    // checkReplacement off: the replacement check fetches full blocks, which the RPC filter refuses,
    // and that turned confirmed mints into an "Invalid parameters" error on screen
    let receipt;
    try {
      receipt = await pc.waitForTransactionReceipt({ hash, timeout: 10 * 60_000, checkReplacement: false });
    } catch {
      throw new Error(`Your transaction was sent (${hash.slice(0, 10)}…), but this page lost track of it. Check it in your wallet or on Etherscan before trying again.`);
    }
    if (receipt.status !== "success") throw new Error("The transaction failed on chain.");
    return { hash, logs: receipt.logs as { address: string; topics: readonly string[] }[] };
  }, [w]);

  const value = useMemo<PhraseState>(() => ({
    session, watch: session ? watchRef.current : null, open, forget, send,
    remembered, unlock, rememberPasskey, rememberPlain: rememberPlainCb, forgetDevice,
  }), [session, open, forget, send, remembered, unlock, rememberPasskey, rememberPlainCb, forgetDevice]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePhrase(): PhraseState {
  const v = useContext(Ctx);
  if (!v) throw new Error("usePhrase outside PhraseProvider");
  return v;
}
