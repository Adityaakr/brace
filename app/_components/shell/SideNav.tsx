"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Icon } from "../Icon";
import { LAST_BOOK_KEY, NAV } from "./nav";
import s from "./shell.module.css";

const BOOK_EVENT = "brace:book";

function subscribeBook(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(BOOK_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(BOOK_EVENT, cb);
  };
}
function readBook(): string | null {
  try {
    return localStorage.getItem(LAST_BOOK_KEY);
  } catch {
    return null; // private mode
  }
}

/** The last book opened on this device (null on the server and before any). */
export function useLastBook(): string | null {
  return useSyncExternalStore(subscribeBook, readBook, () => null);
}

/** "My risk" opens the last book viewed on this device, else the paste screen. */
function useRiskHref() {
  const last = useLastBook();
  return last ? `/w/${encodeURIComponent(last)}` : "/risk";
}

/**
 * Section nav: a sidebar on desktop, a tab bar plus "More" sheet on phones.
 * Reads the pathname for the active item, so the layout renders it inside
 * <Suspense> with <SideNavStatic> (same markup, nothing active) as the
 * prerendered fallback.
 */
export function SideNav() {
  const path = usePathname() ?? "";
  const riskHref = useRiskHref();
  return <NavMarkup path={path} riskHref={riskHref} />;
}

export function SideNavStatic() {
  return <NavMarkup path="" riskHref="/risk" />;
}

function NavMarkup({ path, riskHref }: { path: string; riskHref: string }) {
  // The sheet is open only on the page it was opened from, so navigating closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const moreOpen = openOn === path;
  const hrefOf = (h: string) => (h === "/risk" ? riskHref : h);
  const more = NAV.filter((n) => !n.primary);
  const moreActive = more.some((n) => n.match(path));

  return (
    <>
      <nav className={`app-nav ${s.side}`} aria-label="Sections">
        <ul className={s.sideList}>
          {NAV.map((n) => {
            const active = n.match(path);
            return (
              <li key={n.href}>
                <Link href={hrefOf(n.href)} className={s.sideLink} aria-current={active ? "page" : undefined} title={n.hint}>
                  <Icon name={n.icon} />
                  <span>{n.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <nav className={`app-nav ${s.tabs}`} aria-label="Sections">
        {NAV.filter((n) => n.primary).map((n) => (
          <Link key={n.href} href={hrefOf(n.href)} className={s.tab} aria-current={n.match(path) ? "page" : undefined}>
            <Icon name={n.icon} size={20} />
            <span>{n.label}</span>
          </Link>
        ))}
        <button type="button" className={s.tab} aria-expanded={moreOpen} aria-current={moreActive ? "page" : undefined} onClick={() => setOpenOn(moreOpen ? null : path)}>
          <Icon name="more" size={20} />
          <span>More</span>
        </button>
        {moreOpen ? (
          <div className={s.sheet} role="menu">
            {more.map((n) => (
              <Link key={n.href} href={n.href} className={s.sheetLink} role="menuitem" aria-current={n.match(path) ? "page" : undefined}>
                <Icon name={n.icon} />
                <span className="stack" style={{ "--gap": "1px" } as React.CSSProperties}>
                  <span>{n.label}</span>
                  <span className="tiny faint">{n.hint}</span>
                </span>
              </Link>
            ))}
          </div>
        ) : null}
      </nav>
    </>
  );
}

/** Remembers the book being viewed so "My risk" reopens it. Renders nothing. */
export function RememberBook({ address }: { address: string }) {
  useEffect(() => {
    try {
      localStorage.setItem(LAST_BOOK_KEY, address);
      window.dispatchEvent(new Event(BOOK_EVENT));
    } catch {
      /* private mode */
    }
  }, [address]);
  return null;
}
