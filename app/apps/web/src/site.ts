// Typed view of site.config.json, the single place where the name, domain and X handle live.
// Change them there, then rerun `python3 tools/assets.py` so the images, manifest, robots,
// sitemap, security.txt and nginx config follow.
import raw from "./site.config.json";

export interface SitePage { path: string; changefreq: string; priority: number }

export const SITE = {
  name: raw.name,
  nameAscii: raw.nameAscii,
  shortName: raw.shortName,
  domain: raw.domain,
  url: `https://${raw.domain}`,
  tagline: raw.tagline,
  description: raw.description,
  colors: raw.colors,
  /** The only contact channel. Placeholder "X_HANDLE" until the owner sets it. */
  xHandle: raw.X_HANDLE,
  xUrl: `https://x.com/${raw.X_HANDLE}`,
  hasX: raw.X_HANDLE.length > 0 && raw.X_HANDLE !== "X_HANDLE",
  host: raw.host,
  pages: raw.pages as SitePage[],
  noindex: raw.noindex,
} as const;
