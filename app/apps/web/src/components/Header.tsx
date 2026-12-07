"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CONFIG } from "@/config";
import { namedArt } from "@/lib/art";
import { WalletButton } from "./WalletButton";
import { LockState } from "./flows/Remember";

const LINKS = [
  { href: "/explore", label: "Explore" },
  { href: "/activity", label: "Activity" },
  { href: "/mint", label: "Mint" },
  { href: "/my", label: "My cats" },
  { href: "/vault", label: "Vault" },
  { href: "/docs", label: "Docs" },
] as const;

export function Header() {
  const path = usePathname();
  const current = (href: string) => path === href || path === href + "/" || (href === "/explore" && path?.startsWith("/cat"));
  return (
    <header className="top">
      <div className="wrap">
        <Link className="brand" href="/">
          <img className="px" src={namedArt("hero")} alt="" width={28} height={28} />
          <span className="brand-name">{CONFIG.NAME}</span>
        </Link>
        <nav className="nav" aria-label="Main">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} aria-current={current(l.href) ? "page" : undefined}>{l.label}</Link>
          ))}
        </nav>
        <div className="wallet"><LockState /><WalletButton /></div>
      </div>
    </header>
  );
}
