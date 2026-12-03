import Link from "next/link";
import { Suspense } from "react";
import { getUpcoming } from "../_lib/data";
import { requestNow } from "../_lib/time";
import { Wordmark } from "./Brand";
import { Countdown } from "./Countdown";
import { Icon } from "./Icon";
import { ThemeToggle } from "./ThemeToggle";
import { PlayAlerts } from "./trade/PlayAlerts";
import { WalletMenu } from "./trade/WalletMenu";
import s from "./SiteHeader.module.css";

const MARKETING_NAV = [
  { href: "#problem", label: "The problem" },
  { href: "#how", label: "How it works" },
  { href: "#proof", label: "Live board" },
  { href: "#coverage", label: "Coverage" },
  { href: "#who", label: "Who it's for" },
];

/** Landing page header: section anchors and one way into the product. */
export function MarketingHeader() {
  return (
    <header className={`marketing-header ${s.header}`}>
      <div className={`page ${s.inner}`}>
        <Link href="/" className={s.brand} aria-label="Brace home">
          <Wordmark />
        </Link>
        <nav className={s.anchors} aria-label="On this page">
          {MARKETING_NAV.map((n) => (
            <a key={n.href} href={n.href} className={s.link}>
              {n.label}
            </a>
          ))}
        </nav>
        <div className={s.actions}>
          <ThemeToggle />
          <Link href="/today" className="btn btn-primary btn-sm">
            Open the app
          </Link>
        </div>
      </div>
    </header>
  );
}

/** Product app bar: brand, the next print counting down, plays, wallet, theme. */
export function AppHeader() {
  return (
    <header className={`app-header ${s.appHeader}`}>
      <div className={s.appInner}>
        <Link href="/" className={s.brand} aria-label="Brace home">
          <Wordmark />
        </Link>
        <Suspense fallback={<span />}>
          <NextPrint />
        </Suspense>
        <div className={s.actions}>
          <PlayAlerts />
          <WalletMenu compact />
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

async function NextPrint() {
  const now = await requestNow();
  const [next] = await getUpcoming(now);
  if (!next) return <span />;
  return (
    <Link href={`/e/${next.slug}`} className={s.nextPrint} title={`${next.title}: open the event`}>
      <span className="live-dot" aria-hidden="true" />
      <span className={s.nextLabel}>{next.short}</span>
      <span className="faint">in</span>
      <Countdown to={next.at} serverNow={now} className="num" />
      <Icon name="arrow" size={14} className={s.nextArrow} />
    </Link>
  );
}

export function SiteFooter() {
  return (
    <footer className={s.footer}>
      <div className={`page ${s.footInner}`}>
        <div className={s.footCols}>
          <div className="stack" style={{ "--gap": "10px" } as React.CSSProperties}>
            <Wordmark />
            <p className="small faint" style={{ maxWidth: "46ch" }}>
              The event desk for leveraged traders on Solana. Every scheduled print that can move your book, the odds it liquidates you, and one button to
              take that risk off.
            </p>
          </div>
          <nav className={s.footNav} aria-label="Footer">
            <div className="stack" style={{ "--gap": "8px" } as React.CSSProperties}>
              <span className="tiny faint">Product</span>
              <Link href="/today">Today</Link>
              <Link href="/events">Events</Link>
              <Link href="/markets">Markets</Link>
              <Link href="/w/demo">Demo book</Link>
            </div>
            <div className="stack" style={{ "--gap": "8px" } as React.CSSProperties}>
              <span className="tiny faint">Proof</span>
              <Link href="/board">Board</Link>
              <Link href="/receipts">Receipts</Link>
              <Link href="/calibration">Accuracy</Link>
              <Link href="/api/v1/events">Public API</Link>
            </div>
          </nav>
        </div>
        <div className={s.footLegal}>
          <p className="tiny faint">
            Brace shows <strong>modeled</strong> liquidation odds: a random walk at the asset&apos;s volatility plus a jump at the release. They are
            estimates, not advice, and every receipt is published so you can check them.
          </p>
          <p className="tiny faint">
            Read-only by default: positions come from Phoenix&apos;s public API, no login. Connect a wallet only to act; you sign every transaction
            yourself.
          </p>
        </div>
      </div>
    </footer>
  );
}
