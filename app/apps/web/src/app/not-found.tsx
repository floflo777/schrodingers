// app/not-found.tsx: with `output: "export"` Next writes it to out/404.html, which nginx serves
// for every unknown path (error_page 404 /404.html). Server component, no client JS needed.
import type { Metadata } from "next";
import Link from "next/link";
import { COPY } from "@/copy";
import s from "@/components/extras.module.css";

export const metadata: Metadata = { title: "Page not found", robots: { index: false, follow: false } };

export default function NotFound() {
  return (
    <div className={s.center}>
      <div className={s.stack}>
        {/* 24x24 art scaled by CSS (image-rendering: pixelated); plain <img> on purpose: next/image adds a style attribute the CSP forbids */}
        <img className={s.cat} src="/art/lost.png" width={24} height={24} alt={COPY.notFound.alt} />
        <span className={s.code}>{COPY.notFound.code}</span>
        <h1>{COPY.notFound.title}</h1>
        <p>{COPY.notFound.body}</p>
        <div className={s.actions}>
          <Link className={s.btn} href="/">{COPY.notFound.home}</Link>
        </div>
      </div>
    </div>
  );
}
