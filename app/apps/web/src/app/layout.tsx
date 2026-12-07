import type { ReactNode } from "react";
import { siteMetadata, siteViewport } from "@/metadata";
import { Providers } from "@/components/Providers";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { OfflineBanner } from "@/components/OfflineBanner";
import { UpdateBanner } from "@/components/UpdateBanner";
import { SoldOut } from "@/components/SoldOut";
import "./globals.css";
import "@/styles/a11y.css";

export const metadata = siteMetadata;
export const viewport = { ...siteViewport, viewportFit: "cover" as const };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">Skip to content</a>
        <OfflineBanner />
        <UpdateBanner />
        <Providers>
          <Header />
          <main id="main" tabIndex={-1}>{children}</main>
          <Footer />
          <SoldOut />
        </Providers>
      </body>
    </html>
  );
}
