import Link from "next/link";
import { namedArt } from "@/lib/art";
import { pageMetadata } from "@/metadata";
import { LivePrice } from "@/components/LivePrice";
import { SupplyBar } from "@/components/SupplyBar";
import { TypesGrid } from "@/components/TypesGrid";
import { MarketTeaser } from "@/components/MarketTeaser";
import { MarketStats } from "@/components/MarketStats";
import { VaultPunks } from "@/components/VaultSummary";
import { HowItWorks } from "@/components/HowItWorks";
import { Faq } from "@/components/Faq";

export const metadata = pageMetadata({ title: "Cats held by post-quantum keys", path: "/" });

export default function Home() {
  return (
    <>
      <div className="wrap">
        <section className="hero" aria-labelledby="hero-title">
          <div>
            <h1 id="hero-title">Ten thousand cats held by keys a quantum computer won&rsquo;t break.</h1>
            <p className="lead">The cats live on Ethereum, but each one belongs to your 24-word phrase rather than to your wallet. Your wallet simply pays, and you can mint, collect and trade the cats on a market built into the contract.</p>
            <p className="noexit">A cat can never be handed over to a regular wallet, even by its owner, so every cat in the collection stays protected for as long as it exists.</p>
            <LivePrice />
            <SupplyBar />
          </div>
          <div className="hero-art">
            <img className="px" src={namedArt("hero")} alt="A ginger cat with round glasses and a crystal pendant" width={24} height={24} fetchPriority="high" />
          </div>
        </section>
      </div>

      <section className="section wrap" aria-labelledby="types-title">
        <div className="section-head">
          <h2 id="types-title">The cats</h2>
          <Link href="/explore">Explore all →</Link>
        </div>
        <p className="prose">Three everyday coats and three strange ones, spread like the CryptoPunks types. Each cat wears zero to six traits: something on the head, the eyes, the mouth, around the neck, a mark and a coat. Odd eyes are common to all.</p>
        <TypesGrid />
      </section>

      <section className="section wrap" aria-labelledby="market-title">
        <div className="section-head">
          <h2 id="market-title">On the market</h2>
          <Link href="/explore?listed=1&sort=price-asc">All listings →</Link>
        </div>
        <p className="prose">Owners list their cats and anyone can buy or make an offer, directly on the contract. No royalties, no marketplace fee.</p>
        <MarketStats />
        <MarketTeaser />
      </section>

      <section className="section wrap" aria-labelledby="how-title">
        <div className="section-head">
          <h2 id="how-title">How it works</h2>
          <Link href="/docs">How a cat is protected →</Link>
        </div>
        <HowItWorks />
      </section>

      <section className="section wrap" aria-labelledby="vault-title">
        <div className="section-head">
          <h2 id="vault-title">Where the mint money goes</h2>
          <Link href="/vault">The vault →</Link>
        </div>
        <p className="prose">Mint proceeds buy CryptoPunks that stay locked forever. Nobody can take them out, not even us.</p>
        <VaultPunks limit={8} compact />
      </section>

      <section className="section wrap" id="faq" aria-labelledby="faq-title">
        <div className="section-head"><h2 id="faq-title">Questions</h2></div>
        <Faq />
      </section>
    </>
  );
}
