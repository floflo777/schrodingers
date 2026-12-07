// Drop into the site footer: legal pages, official links, the X account (the only contact).
import Link from "next/link";
import { SITE } from "@/site";
import { COPY } from "@/copy";
import s from "./extras.module.css";

export function SiteFooterLinks() {
  return (
    <>
      <p className="small soft">{COPY.phraseWarning}</p>
      <nav aria-label="Site information" className={s.footerNav}>
        <Link href="/links">Official links</Link>
        <Link href="/#faq">FAQ</Link>
        <Link href="/terms">Terms and risks</Link>
        <Link href="/privacy">Privacy</Link>
        <Link href="/legal">Legal notice</Link>
        {SITE.hasX && <a href={SITE.xUrl} rel="me noopener">X @{SITE.xHandle}</a>}
      </nav>
    </>
  );
}
