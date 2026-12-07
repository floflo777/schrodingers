import { CONFIG } from "@/config";
import { SELECTED_TOTAL } from "@/data/chosen";

const QA: [string, React.ReactNode][] = [
  ["What does “held by post-quantum keys” mean?",
    <>Today's wallets are protected by a kind of signature that a large quantum computer could break. Each {CONFIG.NAME} cat is owned instead by a key drawn from your phrase, using a signature built only from hash functions, and the contract on Ethereum checks it itself. So the cat stays safe even if wallets one day are not.</>],
  ["Why won’t my cat show up in my wallet or on OpenSea?",
    <>To appear in a wallet or on OpenSea, a cat would have to be owned by a wallet, and wallets are exactly what a quantum computer could break. Your cat belongs to your 24-word phrase instead, which is why the market lives inside the contract, with no fee. To see your cats, enter your phrase on the My cats page; it is used inside the page only and never sent anywhere.</>],
  ["Can a cat ever leave its quantum-safe key?",
    <>No. The contract has no way to hand a cat over to a regular wallet, and since it can never be changed, that will stay true for every cat in the collection.</>],
  ["How is the price set?",
    <>By a 24-hour schedule. When minting is on schedule a cat costs 0.02 ETH; every 150 cats ahead of it double the price and every 150 behind halve it, never above 1 ETH. The public mint closes after 48 hours. The page always shows what the next mint pays, and the contract refunds anything you send above it.</>],
  ["Where does the mint money go?",
    <>To a vault that buys CryptoPunks and keeps them locked forever. Nobody can withdraw from it, not even us. The <a href="/vault">vault page</a> shows what it holds.</>],
  ["Were the traits drawn at random?",
    <>Not for every cat. A cat&rsquo;s look comes from a seed computed at mint, and that seed could be worked out before sending the transaction. Some minters used scripts that only minted when the result was a rare type. About {Math.round(SELECTED_TOTAL / 10) * 10} cats were minted that way. Those still held by their minter say &ldquo;Selected at mint&rdquo; on their page; the ones already bought by someone else are not marked. It changes nothing about who owns a cat, how its key protects it, or the vault. The contract can never be changed, so this could not be corrected during the mint. The <a href="/selected-at-mint.json">list of marked cats</a> is public and comes from the mint history on Ethereum: wallets whose share of rare cats could not happen by chance.</>],
  ["Are some cats reserved?",
    <>Yes. Each holder of a BMAP, the founder&rsquo;s earlier collection, can claim one free cat at any time, which keeps {CONFIG.RESERVED.bmap} cats aside, and {CONFIG.RESERVED.founder} more are reserved for the founder. The other {(CONFIG.MAX_SUPPLY - CONFIG.RESERVED.founder - CONFIG.RESERVED.bmap).toLocaleString("en-US")} are open to the public mint. The progress bar counts every cat of the 10,000 and shows the kept ones at its end until they are claimed.</>],
  ["Do I need a new phrase for each cat?",
    <>No. One phrase holds all your cats: every mint uses its next key automatically, whatever wallet pays. You can let this device remember the phrase behind a passkey (Face ID, fingerprint or device PIN), so you unlock it without typing. It stays encrypted on your device and is never sent anywhere.</>],
  ["What if I lose my phrase?",
    <>Then your cats are lost: nobody, including us, can recover them. Anyone who reads your phrase can take them. Write the 24 words on paper and keep them somewhere safe.</>],
  ["Can I sell or give a cat?",
    <>Yes. Listing, accepting an offer and giving are signed with your phrase in the browser. Buying and making an offer only need a wallet to pay. There are no royalties and no marketplace fee.</>],
];

export function Faq() {
  return (
    <div className="faq">
      {QA.map(([q, a]) => (
        <details key={q} id={q.startsWith("Were the traits") ? "faq-traits" : undefined}>
          <summary>{q}</summary>
          <div><p>{a}</p></div>
        </details>
      ))}
    </div>
  );
}
