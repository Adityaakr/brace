"use client";

import { useEffect } from "react";

/*
 * Plays the page's scroll reveals once, on entry, instead of scrubbing them
 * with the scroll (CSS in app/motion.css, "Reveal once"). Put it inside an
 * element marked data-reveal-once; it renders nothing.
 *
 * After hydration, every .reveal / .reveal-left / .reveal-right / .reveal-scale
 * and every child of .stagger that sits wholly below the viewport is marked
 * pending (invisible, and off screen, so nothing visibly hides). When it comes
 * into view it plays a short entrance; children of one .stagger, and reveals
 * that enter together, step one after another. What is on screen at hydration
 * is left alone, and with reduced motion nothing is touched.
 * Sections that stream in after hydration are picked up as they arrive.
 */

const REVEAL = ".reveal, .reveal-left, .reveal-right, .reveal-scale";

export function RevealOnce() {
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const root = document.querySelector("[data-reveal-once]");
    if (!root) return;

    const io = new IntersectionObserver(
      (entries) => {
        let i = 0;
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          io.unobserve(e.target);
          const el = e.target as HTMLElement;
          if (el.classList.contains("stagger")) {
            let k = 0;
            for (const c of Array.from(el.children) as HTMLElement[]) {
              if (c.dataset.ro !== "pending") continue;
              c.style.setProperty("--ro-i", String(k++));
              c.dataset.ro = "in";
            }
          } else {
            el.style.setProperty("--ro-i", String(i++));
            el.dataset.ro = "in";
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px" },
    );

    const below = (el: Element) => el.getBoundingClientRect().top > innerHeight;
    const arm = (scope: ParentNode) => {
      for (const el of Array.from(scope.querySelectorAll<HTMLElement>(REVEAL))) {
        if (el.dataset.ro || !below(el)) continue;
        el.dataset.ro = "pending";
        io.observe(el);
      }
      for (const g of Array.from(scope.querySelectorAll<HTMLElement>(".stagger"))) {
        if (g.dataset.roGroup || !below(g)) continue;
        g.dataset.roGroup = "";
        for (const c of Array.from(g.children) as HTMLElement[]) c.dataset.ro = "pending";
        io.observe(g);
      }
    };

    arm(root);
    // Suspense boundaries stream their sections in after hydration.
    const mo = new MutationObserver((records) => {
      for (const r of records) for (const n of Array.from(r.addedNodes)) if (n instanceof HTMLElement) arm(n.parentElement ?? n);
    });
    mo.observe(root, { childList: true, subtree: true });

    return () => {
      io.disconnect();
      mo.disconnect();
    };
  }, []);
  return null;
}
