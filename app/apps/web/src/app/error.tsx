"use client";
// app/error.tsx: React error boundary for every route segment below the root layout.
// (A crash inside the root layout itself needs app/global-error.tsx, which must render its own <html>.)
import { useEffect } from "react";
import Link from "next/link";
import { COPY } from "@/copy";
import s from "@/components/extras.module.css";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // No third-party error reporting (anonymity, CSP). Console only; see CHECKLIST.md "Error reporting".
    console.error(error);
  }, [error]);

  return (
    <div className={s.center}>
      <div className={s.stack}>
        <img className={s.cat} src="/art/asleep.png" width={24} height={24} alt={COPY.error.alt} />
        <span className={s.code}>{COPY.error.code}</span>
        <h1>{COPY.error.title}</h1>
        <p>{COPY.error.body}</p>
        <div className={s.actions}>
          <button type="button" className={s.btn} onClick={() => reset()}>{COPY.error.retry}</button>
          <Link className={s.btnPlain} href="/">{COPY.error.home}</Link>
        </div>
      </div>
    </div>
  );
}
