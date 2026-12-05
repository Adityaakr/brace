"use client";

import { useHydrated } from "../_lib/useHydrated";

const timeFmt = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });

/** A clock time in the reader's zone, rendered after hydration only (the server cannot know the zone). */
export function ClientTime({ at, className }: { at: number; className?: string }) {
  const hydrated = useHydrated();
  return (
    <time dateTime={new Date(at).toISOString()} className={className}>
      {hydrated ? timeFmt.format(at) : ""}
    </time>
  );
}
