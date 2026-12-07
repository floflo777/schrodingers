import type { NextConfig } from "next";
import { join } from "node:path";
import { writeFileSync } from "node:fs";

// Fully static site (served by nginx). See README.md for the headers nginx must send.
// Stamped into the bundle and into out/version.txt, so an open tab can tell a newer site was deployed.
const BUILD_ID = String(Date.now());
writeFileSync(join(process.cwd(), "public", "version.txt"), BUILD_ID);

const config: NextConfig = {
  env: { NEXT_PUBLIC_BUILD_ID: BUILD_ID },
  output: "export",
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  productionBrowserSourceMaps: false,
  // The sibling packages (art, core) are imported by relative path through tsconfig aliases.
  experimental: { externalDir: true },
  turbopack: { root: join(process.cwd(), "..", "..") },
  outputFileTracingRoot: join(process.cwd(), "..", ".."),
};
export default config;
