import Link from "next/link";
import { Suspense } from "react";
import { aiEnabled } from "@/lib/ai/config";
import { BRAND_NAME } from "../_lib/brand";
import { REPO } from "../_lib/changelog";
import { getUpcoming } from "../_lib/data";
import { requestNow } from "../_lib/time";
import { AskBraceButton } from "./ai/AskBrace";
import { AccountMenu } from "./auth/AccountMenu";
import { Wordmark } from "./Brand";
import { Countdown } from "./Countdown";
import { Search } from "./shell/Search";
import { AlertsBell, AlertsBellStatic, CategoryBar, CategoryBarStatic, HeaderNav, HeaderNavStatic } from "./shell/SideNav";
import { OnlineDot } from "./shell/OnlineDot";
import { PlayAlerts } from "./trade/PlayAlerts";
import { Icon } from "./Icon";
import s from "./SiteHeader.module.css";
import { SourceBadge } from "./SourceBadge";
import { ThemeToggle } from "./ThemeToggle";

/** Anchors on the one-page landing; from /how-it-works, /proof or /about they lead back to the same section. */
const MARKETING_NAV = [
  { href: "/#markets", label: "Markets" },
  { href: "/#how", label: "How it works" },
  { href: "/#odds", label: "Liq odds" },
  { href: "/#proof", label: "Proof" },
  { href: "/#faq", label: "FAQ" },
];

/** Landing header: the template's floating pill, section anchors and one way into the app. */
export function MarketingHeader() {
  return (
    <header className={s.mHeader}>
      <div className={s.pill}>
        <Link href="/" className={s.brand} aria-label={`${BRAND_NAME} home`}>
          <Wordmark size={24} />
        </Link>
        <nav className={s.anchors} aria-label="Brace Markets sections">
          {/* No prefetch: the header is always in view, and prefetching "/" from the other pages preloads stylesheets and photos they never use. */}
          {MARKETING_NAV.map((n) => (
            <Link key={n.href} href={n.href} className={s.anchor} prefetch={false}>
              {n.label}
            </Link>
          ))}
        </nav>
        <ThemeToggle className={s.mTheme} />
        <Link href="/app" className={`btn btn-primary ${s.cta}`}>
          Open the app <Icon name="arrow" size={16} className="arrow" />
        </Link>
      </div>
    </header>
  );
}

/**
 * The exchange header, on every route: brand, the five sections, search
 * ("/" from anywhere), the next high-impact event with its countdown, armed
 * plays, alerts, the light/dark switch and the account. Under it, the category bar. Everything that
 * depends on the request (pathname, the next event) sits in <Suspense>, so
 * the header itself prerenders with each route's static shell.
 */
export function AppHeader() {
  return (
    <header className={`app-header ${s.header}`}>
      <div className={s.bar}>
        {/* The brand leads to the landing page, like every site's logo; Home in the nav opens the app's home. */}
        <Link href="/" className={s.brand} aria-label={`${BRAND_NAME} home`}>
          <Wordmark size={24} />
        </Link>
        <Suspense fallback={<HeaderNavStatic />}>
          <HeaderNav />
        </Suspense>
        <div className={s.search}>
          <Search />
        </div>
        <div className={s.actions}>
          {aiEnabled() ? <AskBraceButton /> : null}
          <Suspense fallback={null}>
            <NextEvent />
          </Suspense>
          <PlayAlerts />
          <Suspense fallback={<AlertsBellStatic />}>
            <AlertsBell />
          </Suspense>
          <ThemeToggle />
          <AccountMenu />
        </div>
      </div>
      <Suspense fallback={<CategoryBarStatic />}>
        <CategoryBar />
      </Suspense>
    </header>
  );
}

async function NextEvent() {
  const now = await requestNow();
  const [next] = await getUpcoming(now);
  if (!next) return null;
  return (
    <Link href={`/e/${next.slug}`} className={s.next} title={`Next high-impact event: ${next.title}`} prefetch={false}>
      <span className="live-dot" aria-hidden="true" />
      <span className={s.nextLabel}>{next.short}</span>
      <Countdown to={next.at} serverNow={now} className="num" />
    </Link>
  );
}

const LINKS = [
  { href: `${REPO}/tree/main/docs`, label: "Docs" },
  { href: "/api/v1/events", label: "API" },
  { href: "/calibration", label: "Accuracy" },
  { href: "/terms", label: "Terms" },
  { href: "/terms#privacy", label: "Privacy" },
  { href: REPO, label: "Source" },
];

/** The exchange status bar: connection state on the left, the legal links on the right. */
export function StatusBar() {
  return (
    <footer className={`app-status ${s.status}`}>
      <div className={s.statusLeft}>
        <OnlineDot />
        <span className={s.statusSep} aria-hidden="true" />
        <span>
          <SourceBadge source="phoenix" label="Phoenix perps" /> · <SourceBadge source="world" label="World markets" /> · <SourceBadge source="solana" label="Solana mainnet" />
        </span>
        <span className={s.statusHide}>Modeled odds, not advice. You sign every transaction.</span>
      </div>
      <nav className={s.statusLinks} aria-label="Footer">
        {LINKS.map((l) =>
          l.href.startsWith("http") ? (
            <a key={l.href} href={l.href} target="_blank" rel="noreferrer">
              {l.label}
            </a>
          ) : (
            <Link key={l.href} href={l.href} prefetch={false}>
              {l.label}
            </Link>
          ),
        )}
      </nav>
    </footer>
  );
}
