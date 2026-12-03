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

/** "My risk" opens the last book viewed on this device, else the paste screen. */
function useRiskHref() {
  const last = useSyncExternalStore(subscribeBook, readBook, () => null);
  return last ? `/w/${encodeURIComponent(last)}` : "/risk";
}

export function SideNav({ footer }: { footer?: React.ReactNode }) {
  const path = usePathname() ?? "";
  const riskHref = useRiskHref();
  // The sheet is open only on the page it was opened from, so navigating closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const moreOpen = openOn === path;
  const hrefOf = (h: string) => (h === "/risk" ? riskHref : h);
  const more = NAV.filter((n) => !n.primary);
  const moreActive = more.some((n) => n.match(path));

  return (
    <>
      <nav className={s.side} aria-label="Sections">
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
        {footer ? <div className={s.sideFoot}>{footer}</div> : null}
      </nav>

      <nav className={s.tabs} aria-label="Sections">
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
