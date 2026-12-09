"use client";

import { useEffect } from "react";

/** Under this width the site shows its phone chrome: a header on top, a tab bar at the bottom. */
const PHONE = "(max-width: 1023px)";

/**
 * The terminal on a phone: the page is the only thing that scrolls, so the
 * chrome gets out of its way. `html[data-terminal]` makes the header solid
 * and docks Brace AI into the terminal; scrolling down sets
 * `data-chrome="tucked"`, which slides the header and the tab bar off screen
 * (the Buy/Sell bar drops to the bottom edge), and any scroll up brings them
 * back. Only a class flip per direction change: the listener is passive and
 * reads scrollY once per frame, so the browser's own scrolling is untouched.
 */
export function useMobileChrome() {
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.terminal = "";
    const mq = window.matchMedia(PHONE);
    let last = window.scrollY;
    let frame = 0;
    const set = (tucked: boolean) => {
      if (tucked) root.dataset.chrome = "tucked";
      else delete root.dataset.chrome;
    };
    const read = () => {
      frame = 0;
      const y = window.scrollY;
      const dy = y - last;
      if (!mq.matches || y < 80) set(false);
      else if (dy > 8) set(true);
      else if (dy < -8) set(false);
      if (Math.abs(dy) > 8 || y < 80) last = y;
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    // Focus moving into the hidden header (a keyboard user tabbing back up) brings it back.
    const onFocus = (e: FocusEvent) => {
      if ((e.target as Element | null)?.closest?.(".app-header, .app-nav")) set(false);
    };
    document.addEventListener("focusin", onFocus);
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("focusin", onFocus);
      if (frame) cancelAnimationFrame(frame);
      delete root.dataset.terminal;
      delete root.dataset.chrome;
    };
  }, []);
}
