"use client";

import { useSyncExternalStore } from "react";

const noop = () => () => {};
const yes = () => true;
const no = () => false;

/**
 * False on the server and during hydration, true after. Local times and
 * countdowns render only when this is true: the server cannot know the
 * reader's time zone or clock, and a mismatch is React error #418.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(noop, yes, no);
}
