// Site-wide <head>: re-export `metadata` and `viewport` from app/layout.tsx, and build per-page
// metadata with pageMetadata() so every page gets its own title, canonical URL and social card.
import type { Metadata, Viewport } from "next";
import { SITE } from "./site";

const OG_IMAGE = { url: "/og.png", width: 1200, height: 630, alt: `${SITE.name}: ${SITE.tagline}` };

export const siteViewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // never set maximumScale / userScalable: pinch zoom is an accessibility requirement
  themeColor: SITE.colors.paper,
  colorScheme: "light",
};

export const siteMetadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { default: SITE.name, template: `%s · ${SITE.name}` },
  description: SITE.description,
  applicationName: SITE.name,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: "/",
    siteName: SITE.name,
    title: SITE.name,
    description: SITE.description,
    locale: "en_US",
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE.name,
    description: SITE.description,
    images: [OG_IMAGE.url],
    ...(SITE.hasX ? { site: `@${SITE.xHandle}`, creator: `@${SITE.xHandle}` } : {}),
  },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large" } },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  manifest: "/site.webmanifest",
  appleWebApp: { capable: true, title: SITE.shortName, statusBarStyle: "default" },
  formatDetection: { telephone: false, email: false, address: false, date: false },
  referrer: "no-referrer",
  category: "art",
  // No `verification`, no analytics tags: nothing third-party in the head (see CHECKLIST.md, anonymity).
};

/**
 * Per-page metadata. Next merges metadata shallowly: a page that sets `openGraph` replaces the
 * whole parent object, so this helper always repeats the image and site name.
 *   export const metadata = pageMetadata({ title: "Market", path: "/market", description: "..." });
 */
export function pageMetadata(p: { title: string; path: string; description?: string; noindex?: boolean }): Metadata {
  const description = p.description ?? SITE.description;
  return {
    title: p.title,
    description,
    alternates: { canonical: p.path },
    openGraph: { type: "website", url: p.path, siteName: SITE.name, title: `${p.title} · ${SITE.name}`, description, locale: "en_US", images: [OG_IMAGE] },
    twitter: { card: "summary_large_image", title: `${p.title} · ${SITE.name}`, description, images: [OG_IMAGE.url] },
    ...(p.noindex ? { robots: { index: false, follow: false } } : {}),
  };
}
