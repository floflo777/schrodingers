// Privacy notice. Written for: no cookies, no analytics, no accounts, no third-party scripts.
// If any of that changes (analytics, Cloudflare features, error reporting), update this page first.
import { pageMetadata } from "@/metadata";
import { SITE } from "@/site";
import s from "@/components/extras.module.css";

export const metadata = pageMetadata({
  title: "Privacy",
  path: "/privacy",
  description: `What the ${SITE.name} website stores and what it never sees.`,
});

const UPDATED = "December 7, 2026";
const LOG_DAYS = 14; // matches the nginx log rotation on the server (daily, 14 files)

export default function PrivacyPage() {
  return (
    <div className={s.prose}>
      <h1>Privacy</h1>
      <p className={s.updated}>Last updated: {UPDATED}</p>

      <h2>The short version</h2>
      <ul>
        <li>No cookies, no analytics, no trackers, no ads, no accounts, no third-party scripts.</li>
        <li>Your 24-word phrase and your keys never leave your browser.</li>
        <li>The server keeps technical logs for {LOG_DAYS} days, then deletes them.</li>
      </ul>

      <h2>What stays in your browser</h2>
      <p>
        The site stores in your browser&apos;s local storage a journal of the actions your keys have signed, so that a one-time key never signs twice,
        and the numbers of the cats it has seen belong to you. It contains no phrase and no secret key. It is never sent to the server.
        You can delete it at any time by clearing this site&apos;s data in your browser (save it first if you still need it).
      </p>

      <h2>What the server receives</h2>
      <ul>
        <li>Like any website: your IP address, the page requested, the time and your browser&apos;s user agent. These access logs are used only to keep the site running and to stop abuse, and are deleted after {LOG_DAYS} days.</li>
        <li>Reads from Ethereum go through this site&apos;s relay (/rpc) and collection data comes from /api. They are rate-limited per IP address. Beyond the access log above, the content of these requests is not logged.</li>
        <li>The site never sends a key, a value derived from your phrase or the list of your cats to the server.</li>
      </ul>

      <h2>Third parties</h2>
      <ul>
        <li>Your wallet (a browser extension or app) is software you chose; its own privacy policy applies to what it does.</li>
        <li>Requests pass through Cloudflare, which protects and delivers the site and processes IP addresses for that purpose only.</li>
        <li>Transactions you send are public on Ethereum forever, like all blockchain data. Linking your Ethereum address to a mint is visible to anyone.</li>
      </ul>

      <h2>Your rights</h2>
      <p>
        Under the GDPR you can ask for access to, or deletion of, data about you. The only data held is the short-lived access log, which cannot be
        linked to you without your IP address and the time of your visit, and it is deleted after 14 days.{SITE.hasX && <> To make a request, send a
        direct message to <a href={SITE.xUrl} rel="me noopener">@{SITE.xHandle}</a> on X.</>} You may also complain to your data protection authority.
      </p>
    </div>
  );
}
