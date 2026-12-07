const WEI = 10n ** 18n;

/** wei (bigint or decimal string) to a number of ETH; precise enough for display only */
export function toEth(wei: bigint | string): number {
  const w = typeof wei === "string" ? BigInt(wei) : wei;
  const whole = w / WEI;
  const frac = w % WEI;
  return Number(whole) + Number(frac) / 1e18;
}

const sig3 = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 3 });
const two = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const one = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const int = new Intl.NumberFormat("en-US");

/** compact ETH amount for lists: 0.0213, 1.45, 12.5, 1,240 */
export function eth(wei: bigint | string | null | undefined, unit = true): string {
  if (wei === null || wei === undefined) return "—";
  const n = toEth(wei);
  let s: string;
  if (n === 0) s = "0";
  else if (n < 1) s = sig3.format(n);
  else if (n < 100) s = two.format(n);
  else if (n < 10_000) s = one.format(n);
  else s = int.format(Math.round(n));
  return unit ? `${s} ETH` : s;
}

/** fixed decimals, for the live price that must visibly move every second */
export function ethFixed(wei: bigint, decimals = 6): string {
  const scale = 10n ** BigInt(18 - decimals);
  const units = (wei + scale / 2n) / scale; // rounded
  const s = units.toString().padStart(decimals + 1, "0");
  return `${s.slice(0, -decimals)}.${s.slice(-decimals)}`;
}

export const num = (n: number) => int.format(n);
export const pct = (x: number) => (x >= 10 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x >= 0.1 ? x.toFixed(2) : x.toFixed(3)) + "%";

export function shortHex(h: string, head = 6, tail = 4): string {
  return h.length <= head + tail + 1 ? h : `${h.slice(0, head)}…${h.slice(-tail)}`;
}

export function ago(at: number, now: number = Date.now() / 1000): string {
  const d = Math.max(0, Math.floor(now - at));
  if (d < 60) return `${d}s ago`;
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  return `${Math.floor(d / 86400)}d ago`;
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const mm = String(m).padStart(2, "0"), ss = String(r).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function dateTime(at: number): string {
  return new Date(at * 1000).toLocaleString("en-US", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
