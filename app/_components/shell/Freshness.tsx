"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { HIDDEN_MAX_AGE_MS, HISTORY_MAX_AGE_MS, isCachedHistoryLoad, isEditing, isStale } from "../../_lib/freshness";

/*
 * One record per document, at module level: the component can remount on a
 * navigation, and what it knows has to outlive that.
 */
/** When each URL's data was last read from the server in this document (epoch ms). */
const readAt = new Map<string, number>();
/** The last Back/Forward: where it went, and when. */
let popped: { href: string; at: number } | null = null;
let documentChecked = false;

const here = () => location.pathname + location.search;

/**
 * Keeps a page on screen from showing an earlier render after Back/Forward or
 * a return to the tab (see app/_lib/freshness.ts). Renders nothing; costs one
 * RSC request only when a page comes back with data past its limit.
 */
export function Freshness() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const href = search ? `${pathname}?${search}` : pathname;

  useEffect(() => {
    const refresh = () => {
      if (isEditing(document.activeElement)) return;
      readAt.set(here(), Date.now());
      router.refresh();
    };

    // 2. A Back/Forward document from the HTTP cache carries the earlier visit's data.
    if (!documentChecked) {
      documentChecked = true;
      if (isCachedHistoryLoad(performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined)) refresh();
    }

    const onPop = () => {
      popped = { href: here(), at: Date.now() };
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

    window.addEventListener("popstate", onPop);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [router]);

  useEffect(() => {
    // Next commits a Back/Forward inside its own popstate listener, which can
    // run before or after ours: decide once the event has been dispatched.
    const t = setTimeout(() => {
      const now = Date.now();
      if (popped && popped.href === href && now - popped.at < 2_000) {
        // 1. Back/Forward inside the app: Next restored its cached render of this URL.
        popped = null;
        if (isStale(readAt.get(href), now, HISTORY_MAX_AGE_MS) && !isEditing(document.activeElement)) {
          readAt.set(href, now);
          router.refresh();
        }
        return;
      }
      // A link, a redirect or the first load: this URL's data was read just now.
      readAt.set(href, now);
    }, 0);
    return () => clearTimeout(t);
  }, [href, router]);

  return null;
}
