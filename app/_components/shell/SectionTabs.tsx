import Link from "next/link";
import { SECTION_TABS } from "./nav";
import s from "./shell.module.css";

const LABEL: Record<keyof typeof SECTION_TABS, string> = { markets: "Markets views", predictions: "Prediction market views", hedge: "Hedge and neutralize views", proof: "Proof views" };

/**
 * The pages inside one section, as a row of pills under the title (the way
 * Hyperliquid's Portfolio and Binance's Futures split their sub-views).
 * `path` is the page's own route, so this renders on the server with no
 * pathname hook and prerenders with its page.
 */
export function SectionTabs({ section, path }: { section: keyof typeof SECTION_TABS; path: string }) {
  const tabs = SECTION_TABS[section];
  // One view is not a choice: no pill row.
  if (tabs.length < 2) return null;
  return (
    <nav className={`tabs-line ${s.subTabs}`} aria-label={LABEL[section]}>
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.match(path) ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
