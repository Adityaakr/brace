import Link from "next/link";
import { Suspense } from "react";
import { getUpcoming } from "../_lib/data";
import { requestNow } from "../_lib/time";
import { Wordmark } from "./Brand";
import { Countdown } from "./Countdown";
import { Icon } from "./Icon";
import { AlertsBell, AlertsBellStatic, HeaderNav, HeaderNavStatic } from "./shell/SideNav";
import { PlayAlerts } from "./trade/PlayAlerts";
import { WalletMenu } from "./trade/WalletMenu";
import s from "./SiteHeader.module.css";

const MARKETING_NAV = [
  { href: "#problem", label: "Problem" },
  { href: "#how", label: "How it works" },
  { href: "#plays", label: "Plays" },
  { href: "#proof", label: "Proof" },
  { href: "#faq", label: "FAQ" },
];

/** Landing header: the template's floating pill, section anchors and one way in. */
export function MarketingHeader() {
  return (
    <header className={`marketing-header ${s.mHeader}`}>
      <div className={s.pill}>
        <Link href="/" className={s.brand} aria-label="Brace home">
          <Wordmark />
        </Link>
        <nav className={s.anchors} aria-label="On this page">
          {MARKETING_NAV.map((n) => (
            <a key={n.href} href={n.href} className={s.anchor}>
              {n.label}
            </a>
          ))}
        </nav>
        <Link href="/today" className={`btn ${s.cta}`}>
          Open the app <Icon name="arrow" size={16} className="arrow" />
        </Link>
      </div>
    </header>
  );
}

/** Product header: the same pill, carrying the sections, the next print and the wallet. */
export function AppHeader() {
  return (
    <header className={`app-header ${s.aHeader}`}>
      <div className={`${s.pill} ${s.appPill}`}>
        <Link href="/" className={s.brand} aria-label="Brace home">
          <Wordmark size={28} />
        </Link>
        <Suspense fallback={<HeaderNavStatic />}>
          <HeaderNav />
        </Suspense>
        <div className={s.actions}>
          <Suspense fallback={null}>
            <NextPrint />
          </Suspense>
          <PlayAlerts />
          <Suspense fallback={<AlertsBellStatic />}>
            <AlertsBell />
          </Suspense>
          <WalletMenu compact />
        </div>
      </div>
    </header>
  );
}

async function NextPrint() {
  const now = await requestNow();
  const [next] = await getUpcoming(now);
  if (!next) return null;
  return (
    <Link href={`/e/${next.slug}`} className={s.nextPrint} title={`${next.title}: open the event`}>
      <span className="live-dot" aria-hidden="true" />
      <span className={s.nextLabel}>{next.short}</span>
      <Countdown to={next.at} serverNow={now} className="num" />
    </Link>
  );
}

const FOOT_COLS = [
  {
    title: "Product",
    links: [
      { href: "/today", label: "Today" },
      { href: "/events", label: "Events" },
      { href: "/markets", label: "Markets" },
      { href: "/risk", label: "My risk" },
      { href: "/board", label: "Liquidation board" },
    ],
  },
  {
    title: "Proof",
    links: [
      { href: "/receipts", label: "Receipts" },
      { href: "/calibration", label: "Accuracy" },
      { href: "/w/demo?tour=1", label: "Guided tour" },
    ],
  },
  {
    title: "Build",
    links: [
      { href: "/api/v1/events", label: "Public API" },
      { href: "/alerts", label: "Alerts" },
      { href: "https://github.com/Adityaakr/brace", label: "Source" },
    ],
  },
];

/** The template's footer: brand and blurb, three link columns, a sign-up field, a legal line. */
export function SiteFooter() {
  return (
    <footer className={s.footer}>
      <div className={`page ${s.footInner}`}>
        <div className={s.footTop}>
          <div className={s.footBrand}>
            <Wordmark size={32} />
            <p>The event desk for leveraged traders on Solana: every scheduled print, the odds it liquidates you, and one button to take that risk off.</p>
          </div>
          <nav className={s.footNav} aria-label="Footer">
            {FOOT_COLS.map((c) => (
              <div key={c.title} className={s.footCol}>
                <span className={s.footTitle}>{c.title}</span>
                {c.links.map((l) => (
                  <Link key={l.href} href={l.href}>
                    {l.label}
                  </Link>
                ))}
              </div>
            ))}
          </nav>
          <div className={s.footSub}>
            <span className={s.footTitle}>A heads-up before the print.</span>
            <p>Opt in once and Brace pings you before the jobs report, the Fed, CPI and every earnings print on a perp you hold.</p>
            <Link href="/alerts" className={s.footField}>
              <span>Push, email or Telegram</span>
              <span className={`btn btn-primary btn-sm ${s.footBtn}`}>Set up</span>
            </Link>
          </div>
        </div>
        <div className={s.footLegal}>
          <p>© Brace 2026. Modeled odds, not advice. Every receipt is public.</p>
          <p>Read-only by default: positions come from public venue APIs, no login. You sign every transaction yourself.</p>
        </div>
      </div>
    </footer>
  );
}
