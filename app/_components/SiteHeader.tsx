import Link from "next/link";
import { Wordmark } from "./Brand";
import { ThemeToggle } from "./ThemeToggle";
import s from "./SiteHeader.module.css";

export function SiteHeader() {
  return (
    <header className={s.header}>
      <div className={`page ${s.inner}`}>
        <Link href="/" className={s.brand} aria-label="Brace home">
          <Wordmark />
        </Link>
        <nav className={s.nav} aria-label="Main">
          <Link href="/w/demo" className={s.link}>
            Demo
          </Link>
          <Link href="/e/next" className={s.link}>
            Board
          </Link>
          <Link href="/calibration" className={s.link}>
            Calibration
          </Link>
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className={s.footer}>
      <div className={`page ${s.footInner}`}>
        <p className="small faint">
          Brace shows <strong>modeled</strong> liquidation odds: a random walk at the asset&apos;s volatility plus a jump at the
          release. They are estimates, not advice, and every receipt is published so you can check them.
        </p>
        <p className="tiny faint">Read-only. Positions from Phoenix&apos;s public API. No wallet connection, no login.</p>
      </div>
    </footer>
  );
}
