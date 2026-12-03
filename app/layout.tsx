import type { Metadata, Viewport } from "next";
import { Instrument_Sans, Instrument_Serif, JetBrains_Mono } from "next/font/google";
import { Suspense } from "react";
import { AppHeader, SiteFooter } from "./_components/SiteHeader";
import { SideNav, SideNavStatic } from "./_components/shell/SideNav";
import { THEME_SCRIPT } from "./_components/ThemeToggle";
import "./globals.css";

// Words: one variable file covering weight and width (display sizes run condensed).
const ui = Instrument_Sans({ variable: "--font-ui", subsets: ["latin"], display: "swap", axes: ["wdth"] });
// The one emphasised word per headline. Italic only, so a single small file.
const accent = Instrument_Serif({ variable: "--font-accent", subsets: ["latin"], weight: "400", style: "italic", display: "swap" });
// Every figure: prices, odds, countdowns.
const num = JetBrains_Mono({ variable: "--font-num", subsets: ["latin"], display: "swap" });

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
    <html lang="en" data-theme="dark" className={`${ui.variable} ${accent.variable} ${num.variable}`} suppressHydrationWarning>
      <head>
        {/* Applies a saved light/dark choice before first paint; pages stay static. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <a href="#main" className="skip">
          Skip to content
        </a>
        {/* Product chrome on every route. The landing page brings its own
            marketing header and hides this chrome with CSS (:has), so no route
            needs the pathname to choose a layout and every shell prerenders. */}
        <AppHeader />
        <div className="app-body">
          <Suspense fallback={<SideNavStatic />}>
            <SideNav />
          </Suspense>
          <div className="app-main">
            <main id="main">{children}</main>
            <SiteFooter />
          </div>
        </div>
      </body>
    </html>
  );
}
