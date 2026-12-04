import Link from "next/link";
import { kalshiShown } from "../../_lib/catalog";
import { SECTION_TABS } from "./nav";
import s from "./shell.module.css";

/**
 * The pages inside one section, as a row of pills under the title (the way
 * Hyperliquid's Portfolio and Binance's Futures split their sub-views).
 * `path` is the page's own route, so this renders on the server with no
 * pathname hook and prerenders with its page.
 */
export function SectionTabs({ section, path }: { section: keyof typeof SECTION_TABS; path: string }) {
  const tabs = SECTION_TABS[section].filter((t) => !("kalshi" in t) || kalshiShown());
  return (
    <nav className={s.subTabs} aria-label={section === "markets" ? "Markets views" : "Proof views"}>
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} className={s.subTab} aria-current={t.match(path) ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
