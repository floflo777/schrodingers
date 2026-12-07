"use client";
// Announces loss of connectivity (polite live region) and says so again when it comes back.
// Mount once in the root layout, right after the skip link.
import { useEffect, useState } from "react";
import { COPY } from "@/copy";
import s from "./extras.module.css";

export function OfflineBanner() {
  const [state, setState] = useState<"online" | "offline" | "back">("online");
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = () => { clearTimeout(t); setState("offline"); };
    const on = () => { setState("back"); t = setTimeout(() => setState("online"), 3000); };
    if (!navigator.onLine) off();
    window.addEventListener("offline", off);
    window.addEventListener("online", on);
    return () => { clearTimeout(t); window.removeEventListener("offline", off); window.removeEventListener("online", on); };
  }, []);
  return (
    <div role="status" aria-live="polite">
      {state !== "online" && <div className={s.banner}>{state === "offline" ? COPY.offline : COPY.backOnline}</div>}
    </div>
  );
}
