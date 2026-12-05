/**
 * The hook for Brace AI on event surfaces (calendar rows, the featured event,
 * the event cards above the markets list, the event page).
 *
 * Contract for the assistant, so it plugs in without touching those pages:
 *  - `<AskBrace about={…} />` (app/_components/events/AskBrace.tsx) is the
 *    only entry point they render. It carries `data-ask-brace="event"`,
 *    `data-ask-id` (calendar row id) and `data-ask-title` on the element.
 *  - With `NEXT_PUBLIC_BRACE_AI=1` it is a link to `askHref(about)`:
 *    `/ai?about=event:<id>&q=<the prompt below>`. The assistant owns `/ai`
 *    (or replaces `askHref` / the component with a drawer of its own).
 *  - Off, it renders a quiet "Soon" chip that does nothing, so no page links
 *    to a route that does not exist yet.
 *  - Citations name their source with `<SourceBadge source={name} />`
 *    (app/_components/SourceBadge.tsx), the official mark beside the name, as
 *    every other source label in the app does.
 */
export const BRACE_AI_ON = process.env.NEXT_PUBLIC_BRACE_AI === "1";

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

export function askHref(a: AskAbout): string {
  return `/ai?${new URLSearchParams({ about: `${a.kind}:${a.id}`, q: askPrompt(a) }).toString()}`;
}
