import type { Metadata, Viewport } from "next";
import { Archivo, Inter_Tight } from "next/font/google";
import { Suspense } from "react";
import { aiEnabled } from "@/lib/ai/config";
import { AskBraceHost } from "./_components/ai/AskBrace";
import { AuthIsland } from "./_components/auth/AuthIsland";
import { AppHeader, StatusBar } from "./_components/SiteHeader";
import { Freshness } from "./_components/shell/Freshness";
import { TabBar, TabBarStatic } from "./_components/shell/SideNav";
import { BRAND_NAME, BRAND_SHORT } from "./_lib/brand";
import { SITE_DESCRIPTION, SITE_TITLE } from "./_lib/headline";
import "./globals.css";
import "./pro.css";
import "./motion.css";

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
  title: { default: SITE_TITLE, template: `%s · ${BRAND_NAME}` },
  description: SITE_DESCRIPTION,
  applicationName: BRAND_NAME,
  // Favicons (app/icon.svg, app/favicon.ico, app/apple-icon.png) and the manifest are file conventions; see `pnpm brand`.
  // Installed on iOS: the short name under the icon, and a solid black status bar (the header has no top safe-area inset to sit under a translucent one).
  appleWebApp: { title: BRAND_SHORT, statusBarStyle: "black" },
  openGraph: { type: "website", siteName: BRAND_NAME },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0d0c10" },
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
        {/* Exchange chrome on every route: header and category bar, the page,
            the status bar (desktop) and the tab bar (phones). Nothing here
            reads the request outside <Suspense>, so every route's shell prerenders. */}
        <AppHeader />
        <div className="app-body">
          <div className="app-main">
            <main id="main">{children}</main>
          </div>
        </div>
        <StatusBar />
        <Suspense fallback={<TabBarStatic />}>
          <TabBar />
        </Suspense>
        <AuthIsland />
        {/* Brace AI: nothing renders (and no chunk loads) unless BRACE_AI_ENABLED is on. */}
        {aiEnabled() ? (
          <Suspense fallback={null}>
            <AskBraceHost />
          </Suspense>
        ) : null}
        {/* Re-reads the server when a page comes back from history or a background tab. */}
        <Freshness />
      </body>
    </html>
  );
}
