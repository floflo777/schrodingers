import { pageMetadata } from "@/metadata";
import { PunkChecker } from "@/components/PunkChecker";
import { VaultGift } from "@/components/VaultGift";
import { VaultPunks, VaultStats } from "@/components/VaultSummary";

export const metadata = pageMetadata({ title: "Vault", path: "/vault", description: "Mint proceeds buy CryptoPunks that stay locked forever." });

export default function VaultPage() {
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>The punk vault</h1>
        <p className="lead">Mint proceeds buy CryptoPunks that stay locked forever. The vault is a contract with no owner: it can only buy a punk that is publicly for sale, and a punk it buys never comes out.</p>
      </div>
      <VaultStats />
      <p className="soft small">Each deposit becomes spendable gradually over one hour, so a burst of mints cannot be captured in the same block by an overpriced listing.</p>

      <section className="section" aria-labelledby="gift-title">
        <h2 id="gift-title">Help the vault buy its punk</h2>
        <VaultGift />
      </section>

      <section className="section" aria-labelledby="punks-title">
        <h2 id="punks-title">Held forever</h2>
        <VaultPunks />
      </section>

      <section className="section" aria-labelledby="buy-title">
        <h2 id="buy-title">Trigger a purchase</h2>
        <p className="prose">Anyone can make the vault buy a punk listed for sale to everyone, as long as its spendable balance covers the price plus the 0.1 ETH paid to whoever triggers it. The images are read from the CryptoPunks contracts on chain.</p>
        <PunkChecker />
      </section>
    </div>
  );
}
