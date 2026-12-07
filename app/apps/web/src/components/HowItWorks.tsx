export function HowItWorks() {
  return (
    <div className="cols3">
      <div className="step">
        <h3>Owned by your phrase</h3>
        <p>A cat is held by a key drawn from your 24-word phrase, using a hash-based signature that quantum computers cannot break. Your usual wallet still pays for the transactions, it just never owns the cat.</p>
      </div>
      <div className="step">
        <h3>One key, one signature</h3>
        <p>Every signed action (giving, listing, accepting an offer) uses up the cat&rsquo;s key and names a fresh one. All the keys come from the same 24-word phrase, which never leaves your browser.</p>
      </div>
      <div className="step">
        <h3>A market in the contract</h3>
        <p>Listings, sales and offers live in the collection contract itself. Buying or making an offer only needs a wallet to pay; the cat moves to a fresh key of your phrase. No royalties, no fee.</p>
      </div>
    </div>
  );
}
