/**
 * The hook for Brace AI on event surfaces (calendar rows, the featured event,
 * the event cards above the markets list, the event page).
 *
 * Contract, so the assistant plugs in without touching those pages:
 *  - `<AskBrace about={…} />` (app/_components/events/AskBrace.tsx) is the
 *    only entry point they render. It carries `data-ask-brace="event"`,
 *    `data-ask-id` (calendar row id) and `data-ask-title` on the element.
 *  - With `BRACE_AI_ENABLED` on (lib/ai/config) it is a button that opens the
 *    Brace AI drawer about that event, with `askPrompt(about)` as its first
 *    suggestion (nothing is sent until the reader picks it or types a
 *    question). See docs/AI.md.
 *  - Off, it renders a quiet "Soon" chip that does nothing.
 *  - Citations name their source with `<SourceBadge source={name} />`
 *    (app/_components/SourceBadge.tsx), the official mark beside the name, as
 *    every other source label in the app does.
 */
export { aiEnabled as braceAiOn } from "@/lib/ai/config";

export interface AskAbout {
  kind: "event";
  /** Calendar row id ("fed-2026-12-09"), the same id `/e/<id>` takes. */
  id: string;
  title: string;
  /** Release time, epoch ms. */
  at: number;
}

/** The question the entry point opens the assistant with. */
export function askPrompt(a: AskAbout): string {
  return `What does ${a.title} mean for Phoenix perps and my positions, and how have markets moved after it before?`;
}
