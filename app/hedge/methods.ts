/**
 * The Hedge and Neutralize section's two tabs and the methods under each, as
 * plain data the server loader, the page copy and the client calculator
 * share. Each method is one of the Neutralize ticket's plays
 * (lib/trade/plays.ts); "Go flat" is Timeout with a 0x target.
 */
import type { PlayKind } from "@/lib/trade/types";

export type HedgeTab = "hedge" | "neutralize";
export type Method = "hedge" | "floor" | "timeout" | "flat" | "shield";

export interface MethodInfo {
  id: Method;
  tab: HedgeTab;
  name: string;
  play: PlayKind;
  /** One sentence: what it does. */
  what: string;
  /** Where it trades. */
  venue: string;
}

export const METHODS: MethodInfo[] = [
  {
    id: "hedge",
    tab: "hedge",
    name: "Decision hedge",
    play: "hedge",
    what: "Buy the outcome of the decision that hurts your position. It pays if that outcome lands, whatever the price does.",
    venue: "World event market",
  },
  {
    id: "floor",
    tab: "hedge",
    name: "Hourly floor",
    play: "floor",
    what: "Buy World's hourly Up/Down round over the release on the side against you. It pays if the hour closes against you.",
    venue: "World Up/Down round",
  },
  {
    id: "timeout",
    tab: "neutralize",
    name: "Timeout",
    play: "timeout",
    what: "Cut leverage before the print with a reduce-only order, and buy the size back when the window closes.",
    venue: "Phoenix orders",
  },
  {
    id: "flat",
    tab: "neutralize",
    name: "Go flat",
    play: "timeout",
    what: "Close the whole position before the print (0 delta through it), and reopen the same size after.",
    venue: "Phoenix orders",
  },
  {
    id: "shield",
    tab: "neutralize",
    name: "Shield",
    play: "shield",
    what: "Move idle cross margin into an isolated position for the window, and move it back after.",
    venue: "Phoenix margin transfers",
  },
];

export const methodInfo = (id: Method): MethodInfo => METHODS.find((m) => m.id === id)!;

export const TABS: { id: HedgeTab; href: string; label: string; sentence: string }[] = [
  {
    id: "hedge",
    href: "/hedge",
    label: "Hedge",
    sentence: "Hedge keeps your Phoenix position at full size and buys a World contract that pays when the release goes against you.",
  },
  {
    id: "neutralize",
    href: "/hedge/neutralize",
    label: "Neutralize",
    sentence: "Neutralize shrinks the position's own risk before the print (less size, or more margin) and puts it back after the window.",
  },
];
