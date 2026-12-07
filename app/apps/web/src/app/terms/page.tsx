// Terms of use and risk disclosure. Draft written for an anonymous, non-professional publisher.
import { pageMetadata } from "@/metadata";
import { CONFIG } from "@/config";
import { SITE } from "@/site";
import { COPY } from "@/copy";
import s from "@/components/extras.module.css";

export const metadata = pageMetadata({
  title: "Terms and risks",
  path: "/terms",
  description: `Terms of use of the ${SITE.name} website and the risks of minting and holding a cat.`,
});

const UPDATED = "December 7, 2026";

export default function TermsPage() {
  return (
    <div className={s.prose}>
      <h1>Terms and risks</h1>
      <p className={s.updated}>Last updated: {UPDATED}</p>

      <div className={s.warn}>
        <p><strong>Read this before you mint.</strong> A cat is a piece of digital art recorded on Ethereum. It is not an investment, it has no promised value, and it can be lost forever if you lose your 24-word phrase.</p>
      </div>

      <h2>1. Who publishes this site</h2>
      <p>
        {SITE.name} is published by an individual acting in a personal, non-professional capacity, who chooses to stay anonymous.
        There is no company behind it.{SITE.hasX && <> The only contact is <a href={SITE.xUrl} rel="me noopener">@{SITE.xHandle}</a> on X.</>}
        The host of the site is named in the <a href="/legal">legal notice</a>.
      </p>

      <h2>2. What the site is</h2>
      <p>
        The site is an interface to two smart contracts on Ethereum: the collection and the punk vault. The contracts have no owner and no administrator,
        cannot be paused, upgraded or changed by anyone, including the publisher. The site only prepares transactions that your own wallet sends, and
        reads public data from the chain. Anyone can use the contracts without this site; if the site disappears, the cats and the vault keep working.
      </p>

      <h2>3. How minting works</h2>
      <ul>
        <li>There are {CONFIG.MAX_SUPPLY.toLocaleString("en-US")} cats. up to {CONFIG.RESERVED.bmap} can be claimed for free, at any time, by whoever holds each BMAP token (one cat per BMAP), and {CONFIG.RESERVED.founder} are reserved for the publisher (the founder reserve) and minted for free. The rest are sold to the public.</li>
        <li>The public mint is open for 48 hours, one cat per transaction. The price follows a 24-hour schedule: 0.02 ETH when minting is exactly on schedule, doubling for every 150 mints ahead of it and halving for every 150 behind, never above 1 ETH. The page sends a little more than the current price; the contract refunds the difference in the same transaction.</li>
        <li>All public mint revenue goes to the punk vault contract, which can only buy CryptoPunks offered for sale publicly and can never sell or move them. Whoever triggers a punk purchase, anyone at all, receives 0.1 ETH from the vault for doing it. The publisher receives nothing from public mints.</li>
        <li>You pay Ethereum network fees for every transaction. They are not refundable, even if the transaction fails.</li>
        <li>The traits of a cat come from data fixed at mint and cannot be chosen or changed.</li>
      </ul>

      <h2>4. Your 24-word phrase and one-time keys</h2>
      <ul>
        <li>A cat belongs to a one-time key derived from your 24-word phrase, not to your wallet. Whoever has the phrase controls the cats. {COPY.phraseWarning}</li>
        <li>The phrase is created and kept only in your browser. It is never sent to the site. If you lose it, nobody can recover your cats: not the publisher, not the contract, not anyone.</li>
        <li>Each key may sign only once. The site keeps a journal in your browser to prevent a key from signing twice. Signing two different actions with the same key, for example from two devices or with another tool, can let someone else take the cat.</li>
        <li>Winternitz one-time signatures are believed to resist quantum computers, but this is cryptography, and no scheme is guaranteed forever.</li>
      </ul>

      <h2>5. The built-in market</h2>
      <p>
        Listings, purchases and bids happen directly between people through the collection contract. The publisher is not a party to any sale,
        does not hold anyone&apos;s funds and takes no fee. A bid cannot be withdrawn during its first hour. Cats are not ERC-721 tokens and are not
        traded on general NFT marketplaces; an offer of a cat anywhere else is not a real cat.
      </p>

      <h2>6. Risks you accept</h2>
      <ul>
        <li>Smart contracts can contain bugs. The contracts were reviewed and tested by the publisher, but they have not been audited by an independent security firm.</li>
        <li>Transactions on Ethereum are final. A mistake cannot be undone.</li>
        <li>The value of a cat can fall to zero, and there may never be a buyer for it. Nothing on this site is financial advice or a promise of profit, utility, roadmap or future work.</li>
        <li>Laws on crypto-assets and their tax treatment change and differ by country. You are responsible for your own taxes and for complying with the law where you live.</li>
        <li>The site may be unavailable, out of date or show wrong data. Before signing, the price is read live from the chain; the chain is the only source of truth.</li>
      </ul>

      <h2>7. Who may use the site</h2>
      <p>You must be of legal age where you live and allowed by your local law to buy and hold crypto-assets. Do not use the site if you are subject to sanctions or if it is illegal for you.</p>

      <h2>8. Withdrawal</h2>
      <p>
        The publisher is not a professional seller. To the extent that consumer law nevertheless applies, a cat is digital content delivered
        immediately and irreversibly by the contract when your transaction is confirmed: by minting you ask for immediate delivery and
        acknowledge that you lose any right of withdrawal.
      </p>

      <h2>9. The art</h2>
      <p>The art of the cats is released under <a href="https://creativecommons.org/publicdomain/zero/1.0/" rel="noopener noreferrer" target="_blank">CC0 1.0 Universal</a>: no rights reserved. Anyone may copy, modify and use the images, including for commercial purposes, without asking permission. Owning a cat therefore gives no exclusive right over its image.</p>

      <h2>10. Liability</h2>
      <p>
        The site and the contracts are provided as they are, without any warranty. To the fullest extent the law allows, the publisher is not liable
        for any loss, including loss of cats, funds, keys or profits, arising from the use of the site, the contracts, your wallet or the Ethereum network.
        Nothing in these terms limits rights that the law says cannot be limited.
      </p>

      <h2>11. Changes</h2>
      <p>These terms may be updated on this page. The contracts themselves can never change.</p>
    </div>
  );
}
