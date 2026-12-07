// The only official places. Phishing kits copy the site and change one address: this list, the X
// account bio and the verified contracts on Etherscan must always say the same thing.
import { CONFIG, isDeployed } from "@/config";
import { SITE } from "@/site";
import s from "./extras.module.css";

export function OfficialLinks() {
  const ex = CONFIG.EXPLORER;
  return (
    <ul className={s.links}>
      <li><span>Website</span><a className={s.mono} href={SITE.url}>{SITE.domain}</a></li>
      {SITE.hasX && (
        <li><span>X (the only contact)</span><a className={s.mono} href={SITE.xUrl} rel="me noopener">@{SITE.xHandle}</a></li>
      )}
      {isDeployed ? (
        <>
          <li><span>Collection contract</span><a className={s.mono} href={`${ex}/address/${CONFIG.COLLECTION}#code`}>{CONFIG.COLLECTION}</a></li>
          <li><span>Punk vault contract</span><a className={s.mono} href={`${ex}/address/${CONFIG.VAULT}#code`}>{CONFIG.VAULT}</a></li>
        </>
      ) : (
        <li><span>Contracts</span><span>Not deployed yet. Any address claiming to be the collection before launch is fake.</span></li>
      )}
      <li><span>Discord, Telegram</span><span>None. There is no official Discord or Telegram: any group using the name is not ours.</span></li>
      <li><span>Marketplaces</span><span>The market is built into the collection contract and this site. Cats are not ERC-721 tokens, so a listing elsewhere is not a real cat.</span></li>
    </ul>
  );
}
