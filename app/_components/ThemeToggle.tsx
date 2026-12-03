"use client";

/*
 * The theme is applied before first paint by the inline script in the root
 * layout (no flash, no cookie, so pages stay static). This button only flips
 * the attribute and remembers the choice.
 */
export function ThemeToggle() {
  function flip() {
    const el = document.documentElement;
    const next = el.dataset.theme === "light" ? "dark" : "light";
    el.dataset.theme = next;
    try {
      localStorage.setItem("brace-theme", next);
    } catch {
      /* private mode: the choice just won't persist */
    }
  }
  return (
    <button type="button" className="btn btn-ghost btn-sm theme-toggle" onClick={flip} aria-label="Toggle light and dark theme">
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <circle cx="12" cy="12" r="4.5" />
        <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" className="theme-rays" />
      </svg>
    </button>
  );
}

export const THEME_SCRIPT = `try{var t=localStorage.getItem("brace-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;
