"use client";

import { useState } from "react";

/** Native share sheet on phones, copy-link on desktop. */
export function ShareButton({ title, text, url, label = "Share" }: { title: string; text?: string; url?: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    const href = url ? new URL(url, location.href).toString() : location.href;
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      try {
        await navigator.share({ title, text, url: href });
        return;
      } catch {
        /* dismissed: fall through to copy */
      }
    }
    try {
      await navigator.clipboard.writeText(href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copy this link", href);
    }
  }
  return (
    <button type="button" className="btn btn-sm" onClick={share} aria-live="polite">
      <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {copied ? <path d="M5 12.5 10 17l9-10" /> : <path d="M12 3v12M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />}
      </svg>
      {/* Keyed so the confirmation pops in each time (app/motion.css, .toast-in). */}
      <span key={copied ? "copied" : "idle"} className={copied ? "toast-in" : undefined}>
        {copied ? "Link copied" : label}
      </span>
    </button>
  );
}
