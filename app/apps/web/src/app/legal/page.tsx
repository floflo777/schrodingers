// Legal notice for an anonymous non-professional publisher: the host is identified, the publisher is not.
// The host's identification of the publisher is kept by the host (see CHECKLIST.md, "Legal").
import { pageMetadata } from "@/metadata";
import { SITE } from "@/site";
import s from "@/components/extras.module.css";

export const metadata = pageMetadata({
  title: "Legal notice",
  path: "/legal",
  description: `Publisher and host of the ${SITE.name} website.`,
});

export default function LegalPage() {
  return (
    <div className={s.prose}>
      <h1>Legal notice</h1>

      <h2>Publisher</h2>
      <p>
        This site is published by an individual acting in a personal, non-professional capacity, who has chosen to remain anonymous.
        The information identifying the publisher has been provided to the host.
      </p>
      {SITE.hasX && (
        <p>
          The only way to reach the publisher is a direct message to <a href={SITE.xUrl} rel="me noopener">@{SITE.xHandle} on X</a>. There is no email
          address, phone number or postal contact.
        </p>
      )}

      <h2>Host</h2>
      <p>
        {SITE.host.name}<br />
        {SITE.host.address}<br />
        {SITE.host.phone}
      </p>

      <h2>Smart contracts</h2>
      <p>
        The collection and the punk vault are smart contracts on Ethereum with no owner and no administrator. Once deployed, nobody, including the
        publisher, can change, pause or remove them. Their addresses are on the <a href="/links">official links</a> page.
      </p>

      {SITE.hasX && (
        <>
          <h2>Reporting</h2>
          <p>To report a security problem or unlawful content, send a direct message to the X account above.</p>
        </>
      )}
    </div>
  );
}
