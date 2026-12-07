import { pageMetadata } from "@/metadata";
import { MyCatsFlow } from "@/components/flows/MyCatsFlow";
import { JournalTools } from "@/components/flows/JournalTools";
import { PendingWithdrawal } from "@/components/PendingWithdrawal";

export const metadata = pageMetadata({ title: "My cats", path: "/my", noindex: true });

export default function MyCatsPage() {
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>My cats</h1>
        <p className="lead">Your cats are not in your wallet. They belong to keys from your 24-word phrase, so this page finds them from the phrase, inside your browser. One phrase holds all your cats, whatever wallet paid for them.</p>
      </div>
      <div className="split">
        <div>
          <MyCatsFlow />
          <h2 className="h3">How your cats are found</h2>
          <p>The page derives your keys from the phrase and compares them, in your browser, with the owner keys of every cat. A match is then confirmed on chain. The phrase and its secret keys never leave your browser: the chain is only asked public questions, such as which key holds a cat.</p>
          <p>On a new device the page checks every cat on chain, which takes a few seconds. After that the device remembers which cats it has seen you own, so the next visit is instant.</p>
          <h2 className="h3">Receiving a cat</h2>
          <p>To receive a cat from someone, open that cat&rsquo;s page with your phrase loaded and make a receiving code. Send the code to the giver: it lets their signature move the cat to a fresh key of yours, and nothing else.</p>
          <h2 className="h3">Selling, giving, accepting an offer</h2>
          <p>Each of these is signed with the cat&rsquo;s current one-time key, which is then retired: the cat moves to the next key of your phrase. A key never signs twice.</p>
          <h2 className="h3">The signing journal</h2>
          <p>This browser keeps a journal of what each key has signed, so that a key can never sign two different actions, and the numbers of the cats it has seen you own. It contains neither the phrase nor any secret key. If you use the same phrase on another device, or before clearing this browser&rsquo;s data, take the journal with you.</p>
          <JournalTools />
        </div>
        <aside aria-label="Your wallet">
          <PendingWithdrawal />
        </aside>
      </div>
    </div>
  );
}
