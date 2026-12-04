import type { Metadata, Viewport } from "next";
import { Archivo, Inter_Tight } from "next/font/google";
import { Suspense } from "react";
import { AppHeader, SiteFooter } from "./_components/SiteHeader";
import { TabBar, TabBarStatic } from "./_components/shell/SideNav";
import "./globals.css";

// The template's two faces, both SIL Open Font License (web use allowed).
// Inter Tight sets every heading and every figure (tabular numerals); Archivo sets running text.
// Both are variable files and both are preloaded: on most routes the LCP element is a paragraph of
// body text, and without the preload Archivo arrives late enough to push LCP past one second.
const display = Inter_Tight({ variable: "--font-display", subsets: ["latin"], display: "swap" });
const body = Archivo({ variable: "--font-body", subsets: ["latin"], display: "swap" });

const SITE =
  process.env.NEXT_PUBLIC_SITE_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: "Brace: the event desk for leveraged traders", template: "%s · Brace" },
  description:
    "Every scheduled print that can move your book, the modeled odds it liquidates each Phoenix perp position, and one button to take that risk off.",
  applicationName: "Brace",
  openGraph: { type: "website", siteName: "Brace" },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0b" },
    { media: "(prefers-color-scheme: light)", color: "#f6f6f3" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" data-theme="dark" className={`${display.variable} ${body.variable}`}>
      <body>
        <a href="#main" className="skip">
          Skip to content
        </a>
        {/* Product chrome on every route. The landing page brings its own
            marketing header and hides this chrome with CSS (:has), so no route
            needs the pathname to choose a layout and every shell prerenders. */}
        <AppHeader />
        <div className="app-body">
          <div className="app-main">
            <main id="main">{children}</main>
            <SiteFooter />
          </div>
        </div>
        <Suspense fallback={<TabBarStatic />}>
          <TabBar />
        </Suspense>
      </body>
    </html>
  );
}
