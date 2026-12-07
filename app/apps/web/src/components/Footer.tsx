import Link from "next/link";
import { CONFIG, isDeployed } from "@/config";
import { SiteFooterLinks } from "./SiteFooterLinks";

const addr = (a: string) => `${CONFIG.EXPLORER}/address/${a}`;

export function Footer() {
  const rows: [string, string][] = [
    ["Collection", CONFIG.COLLECTION],
    ["Punk vault", CONFIG.VAULT],
    ["CryptoPunks", CONFIG.PUNKS],
  ];
  return (
    <footer className="foot">
      <div className="wrap">
        <div>
          <h2 className="label">Contracts</h2>
          <dl>
            {rows.map(([k, v]) => (
              <div key={k} className="contents">
                <dt>{k}</dt>
                <dd>{isDeployed || k === "CryptoPunks" ? <a href={addr(v)} rel="noopener noreferrer" target="_blank">{v}</a> : "Not deployed yet"}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div>
          <h2 className="label">{CONFIG.NAME}</h2>
          <nav aria-label="Footer">
            <Link href="/explore">Explore</Link>
            <Link href="/activity">Activity</Link>
            <Link href="/mint">Mint</Link>
            <Link href="/my">My cats</Link>
            <Link href="/vault">Vault</Link>
            <Link href="/docs">How it&rsquo;s protected</Link>
          </nav>
          <p className="soft small">No royalties, no marketplace fee, no admin key over the cats. Your wallet only relays transactions and your phrase never leaves this browser.</p>
          <SiteFooterLinks />
        </div>
      </div>
    </footer>
  );
}
