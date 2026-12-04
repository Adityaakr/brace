"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { HIDDEN_MAX_AGE_MS, HISTORY_MAX_AGE_MS, isCachedHistoryLoad, isEditing, isStale } from "../../_lib/freshness";

/** The slice of the Navigation API used here (not in every TS lib.dom yet). */
interface NavigateEventLike extends Event {
  navigationType: "push" | "replace" | "reload" | "traverse";
  hashChange: boolean;
  destination: { url: string };
}

/*
 * One record per document, at module level, so a remount loses nothing. The
 * URL is read from `location` in event handlers, never through router hooks:
 * a root-layout component that read the URL while rendering would make every
 * route's prerendered shell depend on it.
 */
/** When each URL's data was last read from the server in this document (epoch ms). */
const readAt = new Map<string, number>();
let documentChecked = false;

const pathOf = (url: string) => {
  const u = new URL(url, location.href);
  return u.pathname + u.search;
};

/**
 * Keeps a page on screen from showing an earlier render after Back/Forward or
 * a return to the tab (see app/_lib/freshness.ts). Renders nothing; costs one
 * RSC request only when a page comes back with data past its limit.
 */
export function Freshness() {
  const router = useRouter();

  useEffect(() => {
    const refresh = () => {
      if (isEditing(document.activeElement)) return;
      readAt.set(pathOf(location.href), Date.now());
      router.refresh();
    };

    if (!documentChecked) {
      documentChecked = true;
      // 2. A Back/Forward document from the HTTP cache carries the earlier visit's data.
      if (isCachedHistoryLoad(performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined)) refresh();
      else readAt.set(pathOf(location.href), Date.now());
    }

    // A link or redirect fetches the new URL's data now. Where the Navigation API
    // is missing, every URL reached by Back counts as stale: one extra refresh.
    const nav = (window as { navigation?: EventTarget }).navigation;
    const onNavigate = (e: Event) => {
      const n = e as NavigateEventLike;
      if (n.hashChange) return;
      const to = pathOf(n.destination.url);
      // Next also replaces the current entry after restoring it on Back: same
      // URL, no new data. A replace counts only when it changes the URL (a redirect).
      if (n.navigationType === "push" || (n.navigationType === "replace" && to !== pathOf(location.href))) readAt.set(to, Date.now());
    };
    // 1. Back/Forward inside the app: Next restores its cached render of the URL
    // in its own popstate listener, which may run after this one, so decide once
    // the event has been dispatched.
    const onPop = () => {
      const href = pathOf(location.href);
      setTimeout(() => {
        if (pathOf(location.href) === href && isStale(readAt.get(href), Date.now(), HISTORY_MAX_AGE_MS)) refresh();
      }, 0);
    };
    // 2. Restored from the browser's back-forward cache after time away.
    let leftAt = 0;
    const onPageHide = () => {
      leftAt = Date.now();
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted && isStale(leftAt || undefined, Date.now(), HISTORY_MAX_AGE_MS)) refresh();
    };
    // 3. A tab coming back into view after a while in the background.
    let hiddenAt = document.hidden ? Date.now() : 0;
    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt && isStale(hiddenAt, Date.now(), HIDDEN_MAX_AGE_MS)) refresh();
      hiddenAt = 0;
    };

    nav?.addEventListener("navigate", onNavigate);
    window.addEventListener("popstate", onPop);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      nav?.removeEventListener("navigate", onNavigate);
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [router]);

  return null;
}
