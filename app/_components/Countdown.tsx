"use client";

import { useSyncExternalStore } from "react";
import { fmtCountdown } from "../_lib/format";

/*
 * One interval for the whole page, however many countdowns render: each
 * Countdown subscribes to a shared 1 Hz clock, and the clock stops when the
 * last one unmounts or the tab is hidden. A slate with ten rows costs one
 * timer and ten text-node updates per second, not ten timers.
 */
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let now = Date.now();

function tick() {
  now = Date.now();
  for (const l of listeners) l();
}

function start() {
  if (timer || listeners.size === 0) return;
  tick();
  timer = setInterval(tick, 1000);
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
}

function subscribe(l: () => void) {
  listeners.add(l);
  if (typeof document === "undefined" || !document.hidden) start();
  return () => {
    listeners.delete(l);
    if (listeners.size === 0) stop();
  };
}

/**
 * serverNow: pass the request time from a dynamic page so the first HTML
 * already shows the right figure; omit it on static pages and the server
 * renders a placeholder that the client fills on hydration.
 */
export function Countdown({ to, serverNow, className }: { to: string; serverNow?: number; className?: string }) {
  const t = useSyncExternalStore<number | null>(
    subscribe,
    () => now,
    () => serverNow ?? null,
  );
  return (
    <time dateTime={to} className={className} suppressHydrationWarning>
      {t === null ? "--:--:--" : fmtCountdown(new Date(to).getTime() - t)}
    </time>
  );
}
