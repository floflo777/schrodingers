// How a cat is protected: the WOTS key, explained for holders. Same content as docs/wots.html.
import { pageMetadata } from "@/metadata";
import { Diagram, DocsDiagrams } from "@/components/docs/DocsBody";

export const metadata = pageMetadata({
  title: "How a cat is protected",
  path: "/docs",
  description: "Why a Schrodinger is not owned by an Ethereum wallet, how its hash-based one-time key works, and where the limits are.",
});

export default function DocsPage() {
  return (
    <DocsDiagrams>
      <article className="docs">
        <h1>How a cat is protected</h1>
        <p className="lead">A cat is not owned by an Ethereum wallet but by a key drawn from your 24-word phrase. That key is made of hashes only. Here is why that matters right now, how it works, and where the limits are.</p>

        <h2><span className="n">1</span>Why everyone got scared in early December</h2>
        <Diagram name="timeline" title="Timeline of the December announcements" />
        <p>Three announcements in one week: the NSA, the tech giants, then OpenAI and Anthropic. All of them say today&rsquo;s cryptography is weakening faster than expected, without saying which part.</p>
        <p>The fear is about the signatures of Bitcoin and Ethereum wallets (ECDSA). They rest on a math problem, elliptic curves, that a quantum computer can solve.</p>

        <h2><span className="n">2</span>Two ways to own an NFT</h2>
        <Diagram name="owners" title="A classic NFT is owned through an ECDSA key; a Schrodinger through a hash-based key" />
        <div className="docs-two">
          <div className="docs-card bad">
            <h3>A classic NFT</h3>
            <p>It belongs to an address, protected by an ECDSA key. From the first transaction on, the public key is visible, and that is where an attacker would start.</p>
            <p><b>If elliptic curves fall, the NFT falls with them.</b></p>
          </div>
          <div className="docs-card good">
            <h3>A Schrodinger</h3>
            <p>It belongs to a fingerprint drawn from your phrase. Moving it takes a signature made of hashes only. The wallet only pays the gas.</p>
            <p><b>If elliptic curves fall, the cat stays put.</b></p>
          </div>
        </div>
        <p>Hashes are the sturdiest building block in cryptography: even a quantum computer cannot reverse them. At best it gets a shortcut that still leaves a huge margin.</p>
        <p>The idea is not new: NIST standardized a hash-only signature in 2024 (SLH-DSA), and the QRL blockchain has used one since 2018. What is rare is using it for the ownership of an NFT.</p>

        <h2><span className="n">3</span>How a transfer works</h2>
        <Diagram name="transfer" title="Recipient makes a code, you sign, any wallet sends, the contract checks and changes the owner" />
        <p>The recipient gives you a receiving code: the cat&rsquo;s number and the fingerprint of a fresh key from their phrase. The code reveals nothing secret.</p>
        <p>Your browser signs &ldquo;this cat to this fingerprint&rdquo; with your phrase. Any wallet sends the transaction, and the contract checks the signature before changing the owner.</p>
        <p>A sale takes the same path: you sign &ldquo;for sale at this price&rdquo;, then the buyer pays and gives the fingerprint of a key from their phrase.</p>

        <h2><span className="n">4</span>Inside a key</h2>
        <p>In a classic wallet, the private key is a single number that signs forever. Here, a key is <b>67 secrets</b> drawn from your phrase.</p>
        <Diagram name="chain" title="One chain: a secret hashed 15 times" />
        <p>Each secret is hashed 15 times in a row, which makes a chain. Each hash is one arrow: you can move forward, never back.</p>
        <Diagram name="derive" title="Phrase, seed, 67 chains, fingerprint" />
        <p>The 67 chain ends, hashed together, give the <b>fingerprint</b>, the counterpart of a public key. It is the only thing the contract keeps, in <code>keyOf[id]</code>.</p>
        <h3 className="q">How many keys?</h3>
        <p>As many as you like: key 1, key 2, key 3… Each one is computed from your phrase, the cat&rsquo;s number and its rank. Nothing is stored, and two keys share no step.</p>

        <h2><span className="n">5</span>Signing, and why 67</h2>
        <p>The action to sign is summed up in 256 bits, then cut into 64 digits from 0 to 15. There is one chain per digit.</p>
        <Diagram name="sign" title="Each chain reveals the step matching its digit" />
        <ul className="docs-legend" aria-hidden="true">
          <li className="k-secret">stays secret</li>
          <li className="k-sig">shown in the signature</li>
          <li className="k-ver">recomputed by the contract</li>
          <li className="k-top">chain end</li>
        </ul>
        <p>On each chain, you show the step that carries its digit. The key does not change: the message picks the steps. Those steps are the signature.</p>
        <p>The contract walks each shown step to the end of its chain, hashes the ends together and compares with the fingerprint. If they match, the action goes through.</p>
        <h3 className="q">And the 3 extra chains?</h3>
        <p>A forger can walk forward in a chain, so raise a digit. Three checksum digits, which go down when the others go up, stop that. 64 plus 3 makes 67.</p>
        <h3 className="q">Why show pieces of the secret?</h3>
        <Diagram name="reveal" title="After signing, the shown step and the rest of the chain are public; the start stays secret" />
        <p>ECDSA proves you know a key without showing any of it, using math that quantum computers attack. A hash has no such structure: the only possible proof is to show what comes before it.</p>
        <p>Once signed, the shown step and the rest of its chain are public. The start stays secret, and so does your phrase.</p>

        <h2><span className="n">6</span>Why a key is used only once</h2>
        <p>A second signature would show other steps, sometimes lower down. Combining the two, a forger could sign in your place. So a key that has signed is never used again.</p>
        <Diagram name="paths" title="After a signature the cat moves to your next key, or to the new owner's key" />
        <p>The signed message always says where the cat goes, and the contract moves it there in the same transaction. The cat never sits on a used key.</p>
        <p>So <code>keyOf[id]</code> changes with every signed action, even when you keep the cat. You can see it on Etherscan, in the <code>Moved</code> event.</p>
        <Diagram name="next" title="Keys 1 and 2 used, key 3 holds the cat, key 4 is next" />

        <h2><span className="n">7</span>The limits, honestly</h2>
        <ul className="docs-list">
          <li><b>ETH stays classic.</b> Gas, sale proceeds and offers go through ordinary wallets.</li>
          <li><b>If keccak256 fell, all of Ethereum would fall</b>, addresses and blocks included. That is far less likely.</li>
          <li><b>Your phrase is everything.</b> Whoever knows it owns your cats, and nobody can recover it if you lose it.</li>
          <li><b>The price</b>: a signature weighs 2,144 bytes instead of 65, and costs a bit more gas.</li>
        </ul>
      </article>
    </DocsDiagrams>
  );
}
