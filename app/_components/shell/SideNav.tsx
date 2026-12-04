"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { Icon } from "../Icon";
import { BOOK_COOKIE, CATEGORIES, LAST_BOOK_KEY, NAV, TABS } from "./nav";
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

function readCookie(): string | null {
  const m = new RegExp(`(?:^|; )${BOOK_COOKIE}=([^;]*)`).exec(document.cookie);
  const v = m ? decodeURIComponent(m[1]!).trim() : "";
  return v ? v : null;
}

/**
 * The account server pages render as "yours" (the `brace_book` cookie), so
 * the header can show the same account the page does. Null on the server and
 * until hydration, then live: sign-in, connect and sign-out all dispatch the
 * book event.
 */
export function useSavedBook(): string | null {
  return useSyncExternalStore(subscribeBook, readCookie, () => null);
}

/**
 * Saves the book on this device: localStorage for the nav, a first-party
 * cookie (a public address, nothing secret) so server pages can render the
 * trader's own exposure. Returns true when the saved book changed.
 */
export function rememberBook(address: string): boolean {
  const changed = readCookie() !== address;
  try {
    localStorage.setItem(LAST_BOOK_KEY, address);
  } catch {
    /* private mode */
  }
  document.cookie = `${BOOK_COOKIE}=${encodeURIComponent(address)}; path=/; max-age=${60 * 60 * 24 * 180}; samesite=lax`;
  window.dispatchEvent(new Event(BOOK_EVENT));
  return changed;
}

export function forgetBook() {
  try {
    localStorage.removeItem(LAST_BOOK_KEY);
  } catch {
    /* private mode */
  }
  document.cookie = `${BOOK_COOKIE}=; path=/; max-age=0; samesite=lax`;
  window.dispatchEvent(new Event(BOOK_EVENT));
}

/*
 * Section nav. Desktop: the five sections in the header. Phones: home and
 * four sections in a bottom tab bar. Both read the pathname for the active
 * item, so the layout renders them inside <Suspense> with the *Static
 * variants (same markup, nothing active) as the prerendered fallback.
 */

export function HeaderNav() {
  return <HeaderLinks path={usePathname() ?? ""} />;
}
export function HeaderNavStatic() {
  return <HeaderLinks path="" />;
}

function HeaderLinks({ path }: { path: string }) {
  return (
    <nav className={`app-nav ${s.links}`} aria-label="Sections">
      {NAV.map((n) => (
        <Link key={n.href} href={n.href} className={s.link} aria-current={n.match(path) ? "page" : undefined} title={n.hint}>
          {n.label}
        </Link>
      ))}
    </nav>
  );
}

export function TabBar() {
  return <Tabs path={usePathname() ?? ""} />;
}
export function TabBarStatic() {
  return <Tabs path="" />;
}

function Tabs({ path }: { path: string }) {
  return (
    <nav className={`app-nav ${s.tabs}`} aria-label="Sections">
      {TABS.map((n) => (
        <Link key={n.href} href={n.href} className={s.tab} aria-current={n.match(path) ? "page" : undefined}>
          <Icon name={n.icon} size={20} />
          <span>{n.label}</span>
        </Link>
      ))}
    </nav>
  );
}

/** The category bar: asset classes open the markets list, event categories open the calendar. */
export function CategoryBar() {
  const path = usePathname() ?? "";
  const q = useSearchParams();
  const active = path === "/markets" ? q?.get("class") : path === "/events" ? (q?.get("cat") === "crypto" ? "crypto-events" : q?.get("cat")) : null;
  return <Categories active={active ?? null} filters={path === "/markets" || path === "/events"} />;
}
export function CategoryBarStatic() {
  return <Categories active={null} filters={false} />;
}
function Categories({ active, filters }: { active: string | null; filters: boolean }) {
  return (
    <nav className={s.cats} aria-label="Categories" data-filters={filters ? "" : undefined}>
      <div className={s.catsInner}>
        {CATEGORIES.map((c) => (
          <Link key={c.key} href={c.href} className={s.cat} aria-current={active === c.key ? "page" : undefined} prefetch={false}>
            {c.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

/** The header bell: Alerts lives where every exchange keeps notifications. */
export function AlertsBell() {
  const path = usePathname() ?? "";
  return (
    <Link href="/alerts" prefetch={false} className={s.bell} aria-label="Alerts" title="Alerts: a heads-up before the print" aria-current={path === "/alerts" ? "page" : undefined}>
      <Icon name="bell" size={18} />
    </Link>
  );
}
export function AlertsBellStatic() {
  return (
    <Link href="/alerts" prefetch={false} className={s.bell} aria-label="Alerts" title="Alerts: a heads-up before the print">
      <Icon name="bell" size={18} />
    </Link>
  );
}

/** Remembers the book being viewed so "My risk" reopens it and Today, market and event pages show it. Renders nothing. */
export function RememberBook({ address }: { address: string }) {
  useEffect(() => {
    rememberBook(address);
  }, [address]);
  return null;
}

/**
 * A connected wallet is the trader saying "this is me": save it as the book
 * and re-render the server page so Today, a market or an event shows it.
 */
export function useAdoptBook(address: string | null | undefined) {
  const router = useRouter();
  useEffect(() => {
    if (address && rememberBook(address)) router.refresh();
  }, [address, router]);
}
