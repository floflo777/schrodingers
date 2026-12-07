import { pageMetadata } from "@/metadata";
import Link from "next/link";
import { CONFIG } from "@/config";
import { LivePrice } from "@/components/LivePrice";
import { SupplyBar } from "@/components/SupplyBar";
import { MintFlow } from "@/components/flows/MintFlow";

export const metadata = pageMetadata({ title: "Mint", path: "/mint", description: "Mint a cat held by a post-quantum key." });

export default function MintPage() {
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>Mint a cat</h1>
        <p className="lead">The public mint is open for 48 hours. The price follows a 24-hour schedule: 0.02 ETH when minting is on pace, higher when it runs ahead, lower when it falls behind. One cat per transaction.</p>
      </div>
      <div className="split">
        <div>
          <MintFlow />
          <h2 className="h3">How the price moves</h2>
          <p>The schedule spreads the public cats evenly over 24 hours. For every 150 cats minted ahead of it the price doubles; for every 150 behind it halves, smoothly in between, and it never goes above 1 ETH. So a rush makes the next cats expensive and a quiet hour makes them cheap, and the price you see is the one the contract charges right now.</p>
          <p>Mint proceeds buy CryptoPunks that stay locked forever.</p>
          <h2 className="h3">What you send</h2>
          <p>The amount sent is a maximum: the page adds a {CONFIG.MINT_MARGIN_PCT}% margin because the price rises a little with every mint and others may mint just before you, and whatever exceeds the real price comes back to you in the same transaction.</p>
          <p className="soft small">After minting, find your cats on <Link href="/my">My cats</Link>.</p>
        </div>
        <aside aria-label="Price and supply">
          <LivePrice cta={false} />
          <SupplyBar />
        </aside>
      </div>
    </div>
  );
}
