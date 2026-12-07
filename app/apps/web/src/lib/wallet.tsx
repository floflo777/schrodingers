"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createWalletClient, custom, getAddress, type Address, type WalletClient } from "viem";
import { mainnet } from "viem/chains";
import { CONFIG } from "@/config";

// Injected wallets discovered with EIP-6963 (no WalletConnect, no project id). The wallet only
// relays transactions: cats belong to one-time keys, never to the connected address.

export interface Eip1193 {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, fn: (...a: never[]) => void): void;
  removeListener?(event: string, fn: (...a: never[]) => void): void;
}
export interface WalletInfo { uuid: string; name: string; icon: string; rdns: string }
export interface WalletDetail { info: WalletInfo; provider: Eip1193 }

interface WalletState {
  wallets: WalletDetail[];
  active: WalletDetail | null;
  account: Address | null;
  chainId: number | null;
  wrongChain: boolean;
  connecting: boolean;
  error: string | null;
  connect(w: WalletDetail): Promise<void>;
  disconnect(): void;
  switchChain(): Promise<void>;
  /** a viem wallet client for the connected account, or null */
  client(): WalletClient | null;
}

const Ctx = createContext<WalletState | null>(null);
const STORE = "pq.wallet.rdns";

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState<WalletDetail[]>([]);
  const [active, setActive] = useState<WalletDetail | null>(null);
  const [account, setAccount] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const restored = useRef(false);

  const attach = useCallback(async (w: WalletDetail, interactive: boolean) => {
    const method = interactive ? "eth_requestAccounts" : "eth_accounts";
    const accounts = (await w.provider.request({ method })) as string[];
    if (!accounts.length) return false;
    setActive(w);
    setAccount(getAddress(accounts[0]!));
    setChainId(Number(await w.provider.request({ method: "eth_chainId" })));
    return true;
  }, []);

  // discovery
  useEffect(() => {
    const onAnnounce = (e: Event) => {
      const d = (e as CustomEvent<WalletDetail>).detail;
      if (!d?.info?.uuid || typeof d.provider?.request !== "function") return;
      setWallets((ws) => (ws.some((w) => w.info.uuid === d.info.uuid || w.info.rdns === d.info.rdns) ? ws : [...ws, d]));
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    return () => window.removeEventListener("eip6963:announceProvider", onAnnounce);
  }, []);

  // silent reconnect to the wallet used last time
  useEffect(() => {
    if (restored.current) return;
    const rdns = localStorage.getItem(STORE);
    const w = rdns ? wallets.find((x) => x.info.rdns === rdns) : undefined;
    if (!w) return;
    restored.current = true;
    attach(w, false).catch(() => {});
  }, [wallets, attach]);

  // follow account and chain changes
  useEffect(() => {
    const p = active?.provider;
    if (!p?.on) return;
    const onAccounts = (accs: string[]) => setAccount(accs[0] ? getAddress(accs[0]) : null);
    const onChain = (id: string) => setChainId(Number(id));
    p.on("accountsChanged", onAccounts as never);
    p.on("chainChanged", onChain as never);
    return () => { p.removeListener?.("accountsChanged", onAccounts as never); p.removeListener?.("chainChanged", onChain as never); };
  }, [active]);

  const connect = useCallback(async (w: WalletDetail) => {
    setConnecting(true); setError(null);
    try {
      if (await attach(w, true)) localStorage.setItem(STORE, w.info.rdns);
    } catch (e) {
      setError((e as { code?: number }).code === 4001 ? "Connection refused in the wallet." : "The wallet did not answer.");
    } finally { setConnecting(false); }
  }, [attach]);

  const disconnect = useCallback(() => {
    localStorage.removeItem(STORE);
    setActive(null); setAccount(null); setChainId(null);
  }, []);

  const switchChain = useCallback(async () => {
    if (!active) return;
    try { await active.provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x" + CONFIG.CHAIN_ID.toString(16) }] }); }
    catch { setError("Switch the network in your wallet."); }
  }, [active]);

  const client = useCallback(() => (active && account
    ? createWalletClient({ account, chain: { ...mainnet, id: CONFIG.CHAIN_ID }, transport: custom(active.provider) })
    : null), [active, account]);

  const value = useMemo<WalletState>(() => ({
    wallets, active, account, chainId, wrongChain: chainId !== null && chainId !== CONFIG.CHAIN_ID,
    connecting, error, connect, disconnect, switchChain, client,
  }), [wallets, active, account, chainId, connecting, error, connect, disconnect, switchChain, client]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet(): WalletState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet outside WalletProvider");
  return v;
}
