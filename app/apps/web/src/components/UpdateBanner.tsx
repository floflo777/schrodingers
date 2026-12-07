"use client";
import { useEffect, useState } from "react";
import s from "./extras.module.css";

/** checks every minute whether a newer version of the site was deployed, and offers to reload */
export function UpdateBanner() {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const mine = process.env.NEXT_PUBLIC_BUILD_ID;
    if (!mine) return;
    const check = () => fetch(`/version.txt?t=${Date.now()}`, { cache: "no-store" }).then((r) => (r.ok ? r.text() : "")).then((v) => { if (v.trim() && v.trim() !== mine) setStale(true); }).catch(() => {});
    const t = setInterval(check, 60_000);
    return () => clearInterval(t);
  }, []);
  if (!stale) return null;
  return (
    <div className={s.banner} role="status">
      A newer version of the site is out. <button type="button" className="btn sm plain" onClick={() => window.location.reload()}>Reload</button>
    </div>
  );
}
