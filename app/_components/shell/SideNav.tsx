"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { Icon } from "../Icon";
import { BOOK_COOKIE, LAST_BOOK_KEY, NAV } from "./nav";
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
  return m ? decodeURIComponent(m[1]!) : null;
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

/** "My risk" opens the last book viewed on this device, else the paste screen. */
function useRiskHref() {
  const last = useLastBook();
  return last ? `/w/${encodeURIComponent(last)}` : "/risk";
}

/*
 * Section nav, in the template's floating pill. Desktop: the five sections
 * inside the header pill. Phones: the same five in a floating tab bar. Both
 * read the pathname for the active item, so the layout renders them inside
 * <Suspense> with the *Static variants (same markup, nothing active) as the
 * prerendered fallback.
 */

export function HeaderNav() {
  const path = usePathname() ?? "";
  return <HeaderLinks path={path} riskHref={useRiskHref()} />;
}
export function HeaderNavStatic() {
  return <HeaderLinks path="" riskHref="/risk" />;
}

function HeaderLinks({ path, riskHref }: { path: string; riskHref: string }) {
  return (
    <nav className={`app-nav ${s.links}`} aria-label="Sections">
      {NAV.map((n) => (
        <Link key={n.href} href={n.href === "/risk" ? riskHref : n.href} className={s.link} aria-current={n.match(path) ? "page" : undefined} title={n.hint}>
          {n.label}
        </Link>
      ))}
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
  return (
    <nav className={`app-nav ${s.tabs}`} aria-label="Sections">
      {NAV.map((n) => (
        <Link key={n.href} href={n.href === "/risk" ? riskHref : n.href} className={s.tab} aria-current={n.match(path) ? "page" : undefined}>
          <Icon name={n.icon} size={20} />
          <span>{n.label}</span>
        </Link>
      ))}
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
