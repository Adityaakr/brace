import { type ReactNode, ViewTransition } from "react";

/*
 * Route change motion. A template remounts when the top-level route changes
 * (/events -> /markets), not on a re-read of the same page or on a move inside
 * one section (/trade/SOL -> /trade/BTC keeps its terminal and sockets). In a
 * client navigation the old page fades up and out and the new one settles in
 * (app/motion.css, page-out / page-in). The first load runs no transition, so
 * LCP is untouched; default="none" keeps live re-reads and Suspense reveals
 * inside the page from animating.
 */
export default function Template({ children }: { children: ReactNode }) {
  return (
    <ViewTransition enter="page-in" exit="page-out" default="none">
      {children}
    </ViewTransition>
  );
}
