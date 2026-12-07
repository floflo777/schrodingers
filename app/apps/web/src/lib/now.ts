"use client";
import { useSyncExternalStore } from "react";

// One shared one-second clock for every countdown on the page. Before hydration it reads 0, so the
// static HTML and the first client render agree; components render a placeholder while it is 0.

let current = 0;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(fn: () => void) {
  listeners.add(fn);
  if (!timer) {
    current = Math.floor(Date.now() / 1000);
    timer = setInterval(() => { current = Math.floor(Date.now() / 1000); listeners.forEach((l) => l()); }, 1000);
  }
  return () => {
    listeners.delete(fn);
    if (!listeners.size && timer) { clearInterval(timer); timer = null; }
  };
}

export function useNow(): number {
  return useSyncExternalStore(subscribe, () => current || Math.floor(Date.now() / 1000), () => 0);
}
