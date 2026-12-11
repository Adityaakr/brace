"use client";

import { currentTheme, setTheme } from "../_lib/theme";
import s from "./SiteHeader.module.css";

/*
 * The header's light/dark switch. The theme is already on <html> before first
 * paint (THEME_SCRIPT in app/_lib/theme.ts), and CSS picks which icon shows,
 * so this renders the same markup on the server and the client: no state, no
 * hydration mismatch, nothing to wait for.
 */
export function ThemeToggle({ className }: { className?: string }) {
  function flip() {
    const root = document.documentElement;
    // Swap every colour in one frame: no element runs its own colour transition at its own pace.
    root.setAttribute("data-theme-switching", "");
    setTheme(currentTheme() === "light" ? "dark" : "light");
    requestAnimationFrame(() => requestAnimationFrame(() => root.removeAttribute("data-theme-switching")));
  }
  return (
    <button type="button" className={`${s.theme} ${className ?? ""}`} onClick={flip} aria-label="Switch between light and dark theme" title="Light or dark theme">
      {/* Sun: shown in the dark theme (switch to light). */}
      <svg className={s.sun} width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
      </svg>
      {/* Moon: shown in the light theme (switch to dark). */}
      <svg className={s.moon} width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
        <path d="M19.5 14.2A7.5 7.5 0 0 1 9.8 4.5a7.5 7.5 0 1 0 9.7 9.7Z" />
      </svg>
    </button>
  );
}
