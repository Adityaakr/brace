"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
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

/*
 * Section nav, in the template's floating pill. Desktop: links inside the
 * header pill (all eight from 1200px, five plus "More" below that). Phones:
 * a floating tab bar with the rest under "More". Both read the pathname for
 * the active item, so the layout renders them inside <Suspense> with the
 * *Static variants (same markup, nothing active) as the prerendered fallback.
 */

export function HeaderNav() {
  const path = usePathname() ?? "";
  return <HeaderLinks path={path} riskHref={useRiskHref()} />;
}
export function HeaderNavStatic() {
  return <HeaderLinks path="" riskHref="/risk" />;
}

function HeaderLinks({ path, riskHref }: { path: string; riskHref: string }) {
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  const ref = useRef<HTMLDivElement>(null);
  const hrefOf = (h: string) => (h === "/risk" ? riskHref : h);
  const more = NAV.filter((n) => !n.primary && n.href !== "/board");
  const moreActive = more.some((n) => n.match(path));

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpenOn(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpenOn(null);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <nav className={`app-nav ${s.links}`} aria-label="Sections">
      {NAV.map((n) => (
        <Link
          key={n.href}
          href={hrefOf(n.href)}
          className={s.link}
          data-extra={!n.primary && n.href !== "/board" ? "" : undefined}
          aria-current={n.match(path) ? "page" : undefined}
          title={n.hint}
        >
          {n.label}
        </Link>
      ))}
      <div className={s.moreWrap} ref={ref}>
        <button type="button" className={s.link} aria-expanded={open} aria-current={moreActive ? "page" : undefined} onClick={() => setOpenOn(open ? null : path)}>
          More
          <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
        {open ? (
          <div className={s.dropdown} role="menu">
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
      </div>
    </nav>
  );
}

export function TabBar() {
  const path = usePathname() ?? "";
  return <Tabs path={path} riskHref={useRiskHref()} />;
}
export function TabBarStatic() {
  return <Tabs path="" riskHref="/risk" />;
}

function Tabs({ path, riskHref }: { path: string; riskHref: string }) {
  // The sheet is open only on the page it was opened from, so navigating closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const moreOpen = openOn === path;
  const hrefOf = (h: string) => (h === "/risk" ? riskHref : h);
  const more = NAV.filter((n) => !n.primary);
  const moreActive = more.some((n) => n.match(path));
  return (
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
