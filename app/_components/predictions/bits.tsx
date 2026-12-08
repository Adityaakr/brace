import type { Impact } from "@/lib/calendar";
import type { CrowdSource } from "@/lib/crowd/types";
import { SOURCE_LABEL } from "@/lib/crowd/types";
import { braceAiOn } from "../../_lib/ai";
import type { PredCard } from "../../_lib/predictions";
import { AskAbout } from "../ai/AskBrace";
import { AskBrace } from "../events/AskBrace";
import { SourceBadge } from "../SourceBadge";
import x from "./explorer.module.css";

/** Three bars, filled to the event's impact (high, medium, low), the calendar's own signal. */
export function ImpactBars({ level }: { level: Impact }) {
  return (
    <span className={x.impact} data-level={level} role="img" aria-label={`${level} impact`}>
      <i />
      <i />
      <i />
    </span>
  );
}

/** The official marks of every venue pricing a question, overlapped, named for screen readers once. */
export function VenueStack({ sources, world = false }: { sources: CrowdSource[]; world?: boolean }) {
  const uniq = [...new Set(sources)];
  return (
    <span className={x.stack} title={[...(world ? ["World (where you trade)"] : []), ...uniq.map((s) => SOURCE_LABEL[s])].join(", ")}>
      {world ? (
        <span className={x.stackMark}>
          <SourceBadge source="world" label="World" logoOnly />
        </span>
      ) : null}
      {uniq.map((s) => (
        <span key={s} className={x.stackMark}>
          <SourceBadge source={s} label={SOURCE_LABEL[s]} logoOnly />
        </span>
      ))}
    </span>
  );
}

/**
 * Brace AI's "Ask about this" for a question: the event slot (app/_lib/ai.ts) when the question
 * resolves on a calendar event; for a price target with no event, the assistant about its
 * underlying market, only while Brace AI is on. Nothing otherwise.
 */
export function AskQuestion({ c }: { c: PredCard }) {
  if (c.event) return <AskBrace about={{ kind: "event", id: c.event.id, title: c.event.title, at: c.event.at }} label="Ask about this" />;
  if (c.underlying && braceAiOn()) {
    const sym = c.underlying.symbol;
    return (
      <AskAbout
        context={{ kind: "market", symbol: sym }}
        label={sym}
        prompt={`${c.title}: the crowd prices ${c.lead.headline}. Where does my ${sym} position liquidate against those levels?`}
        data={{ "data-ask-brace": "market", "data-ask-id": sym, "data-ask-title": c.title }}
      >
        Ask about this
      </AskAbout>
    );
  }
  return null;
}
