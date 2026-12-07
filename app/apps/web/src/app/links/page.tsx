import { pageMetadata } from "@/metadata";
import { OfficialLinks } from "@/components/OfficialLinks";
import { COPY } from "@/copy";
import { SITE } from "@/site";
import s from "@/components/extras.module.css";

export const metadata = pageMetadata({
  title: "Official links",
  path: "/links",
  description: `The only official website, account and contract addresses of ${SITE.name}. Check here before you sign anything.`,
});

export default function LinksPage() {
  return (
    <div className={s.prose}>
      <h1>Official links</h1>
      <p>Before you sign anything, check that the address in your browser bar and the contract your wallet shows match this page exactly.</p>
      <OfficialLinks />
      <div className={s.warn}>
        <p><strong>{COPY.phraseWarning}</strong></p>
        <p>No one will DM you first. There is no support team, no airdrop to claim, no &ldquo;validation&rdquo; or &ldquo;sync&rdquo; of your wallet. Messages like that are scams.</p>
      </div>
      <h2>How to check a contract</h2>
      <ul>
        <li>The address matches the one above, character for character (do not compare only the first and last characters).</li>
        <li>Etherscan shows the source code as verified, and the contract name is Collection or PunkVault.</li>
        <li>Your wallet shows a transaction to that address, never a signature request for a permit or an approval: this site never asks for one.</li>
      </ul>
    </div>
  );
}
