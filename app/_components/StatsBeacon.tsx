"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { track, trackingOff } from "@/lib/stats/client";

const MAX_ERRORS = 5;

/**
 * Brace's own page-view and error counts (lib/stats/client.ts): one event per
 * route change, and uncaught script errors by kind (never their text).
 * Renders nothing.
 */
export function StatsBeacon() {
  const path = usePathname();
  useEffect(() => {
    // The private dashboard does not count itself.
    if (path && !path.startsWith("/stats/")) track("pageview");
  }, [path]);
  useEffect(() => {
    if (trackingOff()) return;
    let n = 0;
    const onError = (e: ErrorEvent) => {
      if (n++ < MAX_ERRORS) track("error", { kind: "js", code: e.error?.name ?? "Error" });
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      if (n++ < MAX_ERRORS) track("error", { kind: "promise", code: e.reason instanceof Error ? e.reason.name : typeof e.reason });
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
