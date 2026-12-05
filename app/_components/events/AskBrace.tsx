import { askPrompt, braceAiOn, type AskAbout } from "../../_lib/ai";
import { AskAbout as OpenDrawer } from "../ai/AskBrace";
import s from "./parts.module.css";

/**
 * "Ask Brace AI about this event": the one slot every event surface renders.
 * See app/_lib/ai.ts for the contract. On, it is a small client button that
 * opens the Brace AI drawer about the event; off, a quiet "Soon" chip with no
 * JavaScript.
 */
export function AskBrace({ about, label = "Ask Brace AI" }: { about: AskAbout; label?: string }) {
  const data = { "data-ask-brace": about.kind, "data-ask-id": about.id, "data-ask-title": about.title };
  if (braceAiOn()) {
    return (
      <OpenDrawer context={{ kind: "event", id: about.id }} label={about.title} prompt={askPrompt(about)} className={`btn btn-sm ${s.ask}`} data={data}>
        {label}
      </OpenDrawer>
    );
  }
  return (
    <span className={s.ask} aria-disabled="true" title={`Brace AI is coming: ask it anything about ${about.title}`} {...data}>
      <Spark4 />
      {label}
      <span className={s.soon}>Soon</span>
    </span>
  );
}

function Spark4() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 0.5c.5 3.9 3.6 7 7.5 7.5-3.9.5-7 3.6-7.5 7.5C7.5 11.6 4.4 8.5.5 8 4.4 7.5 7.5 4.4 8 .5Z" fill="currentColor" />
    </svg>
  );
}
