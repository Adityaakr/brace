/*
 * Light and dark themes. The theme is the `data-theme` attribute on <html>;
 * every colour is a CSS token that the attribute switches (app/globals.css).
 *
 * THEME_SCRIPT runs inline in <head> before first paint, so a page never
 * flashes the wrong theme. It applies the stored choice, or else the system
 * preference, and keeps following the system while no choice is stored. A
 * choice is stored only when it differs from the system preference: flipping
 * back to match the system clears it, so the site follows the system again.
 * No cookie and no server read, so every route's shell stays static.
 */

export type Theme = "light" | "dark";

export const THEME_KEY = "brace-theme";

/** Kept small and dependency-free: it is inlined into every HTML response. */
export const THEME_SCRIPT = `(function(){var d=document.documentElement,k=${JSON.stringify(THEME_KEY)},m=window.matchMedia&&matchMedia("(prefers-color-scheme: light)");function s(){var t=null;try{t=localStorage.getItem(k)}catch(e){}if(t!=="light"&&t!=="dark")t=m&&m.matches?"light":"dark";d.dataset.theme=t}s();if(m&&m.addEventListener)m.addEventListener("change",s)})()`;

export function currentTheme(): Theme {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

function systemTheme(): Theme {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** Applies a theme and remembers it (or forgets it, when it is the system's own). */
export function setTheme(next: Theme): void {
  document.documentElement.dataset.theme = next;
  try {
    if (next === systemTheme()) localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, next);
  } catch {
    /* storage blocked (private mode): the choice lasts for this page only */
  }
}

/** Calls `fn` whenever the theme changes (toggle, system change, another tab). Returns the unsubscribe. */
export function onThemeChange(fn: () => void): () => void {
  const mo = new MutationObserver(fn);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  // Another tab stored a choice: apply it here too.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== THEME_KEY) return;
    const t = e.newValue === "light" || e.newValue === "dark" ? e.newValue : systemTheme();
    document.documentElement.dataset.theme = t;
  };
  window.addEventListener("storage", onStorage);
  return () => {
    mo.disconnect();
    window.removeEventListener("storage", onStorage);
  };
}

/** Reads a colour token from the page (for canvas charts and other places CSS cannot reach). */
export function cssToken(name: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}
