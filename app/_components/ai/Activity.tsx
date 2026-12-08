"use client";

import { useState } from "react";
import { BRANDS } from "../../_lib/brands";
import { SourceLogo } from "../SourceBadge";
import { Icon, type IconName } from "../Icon";
import type { Step } from "./chat";
import { formatElapsed } from "./reasoning";
import { AgentProgress } from "./Thinking";
import s from "./ai.module.css";
import t from "./thinking.module.css";

/**
 * What Brace AI did for one answer: every data read the server ran, in
 * order, with what it read, what came back and how long it took. Nothing here
 * is decorative; a step exists only because the server reported it.
 *
 * Open while the answer is being worked out, folded to one line ("4 reads ·
 * 6.2s") once the text starts, so the answer never jumps down the panel; the
 * reader can open or close it any time.
 */

const TOOL_MARK: Record<string, IconName | "phoenix" | "world"> = {
  list_events: "calendar",
  get_event: "calendar",
  get_market: "phoenix",
  list_markets: "phoenix",
  get_crowd_odds: "odds",
  get_world_markets: "world",
  liq_odds: "risk",
  my_positions: "wallet",
};

function Mark({ tool }: { tool: string }) {
  const m = TOOL_MARK[tool] ?? "spark";
  if (m === "phoenix" || m === "world") return <SourceLogo brand={BRANDS[m]} alt="" className={s.stepLogo} />;
  return <Icon name={m} size={14} />;
}

function StepRow({ step }: { step: Step }) {
  return (
    <li className={`${s.step} swap`} data-status={step.status}>
      <span className={s.stepMark} aria-hidden="true">
        <Mark tool={step.tool} />
      </span>
      <span className={s.stepBody}>
        <span className={s.stepLine}>
          <span className={step.status === "run" ? t.shimmer : s.stepLabel}>{step.status === "run" ? step.label : step.past}</span>
          {step.detail ? <span className={s.stepDetail}>{step.detail}</span> : null}
        </span>
        {step.summary ? <span className={s.stepSummary}>{step.summary}</span> : null}
      </span>
      <span className={s.stepEnd}>
        {step.status === "run" ? (
          <span className={`live-dot ${s.stepLive}`} aria-label="Running" />
        ) : (
          <>
            <span className={s.stepMs}>{step.ms === undefined ? "" : step.ms < 1 ? "<1 ms" : step.ms < 100 ? `${step.ms} ms` : formatElapsed(step.ms)}</span>
            <span className={s.stepState} aria-label={step.status === "done" ? "Done" : "Did not answer"}>
              <Icon name={step.status === "done" ? "check" : "close"} size={13} />
            </span>
          </>
        )}
      </span>
    </li>
  );
}

export function Activity({ id, steps, streaming, writing, since, ms }: { id: string; steps: Step[]; streaming: boolean; writing: boolean; since: number; ms?: number }) {
  const [user, setUser] = useState<boolean | null>(null);
  if (!steps.length) {
    // Before the first read: the model is working out what to read.
    if (!streaming || writing) return null;
    return (
      <div className={s.activity}>
        <div className={s.actHead} data-static="">
          <span className={s.actIcon} aria-hidden="true">
            <Icon name="spark" size={14} />
          </span>
          <AgentProgress label="Thinking" since={since} />
        </div>
      </div>
    );
  }
  const open = user ?? (streaming && !writing);
  let running: Step | undefined;
  for (const x of steps) if (x.status === "run") running = x;
  const failed = steps.filter((x) => x.status === "error").length;
  const reads = `${steps.length} ${steps.length === 1 ? "read" : "reads"}`;
  const regionId = `act-${id}`;
  return (
    <div className={s.activity} data-open={open ? "" : undefined}>
      <button type="button" className={s.actHead} aria-expanded={open} aria-controls={regionId} onClick={() => setUser(!open)}>
        <span className={s.actIcon} aria-hidden="true">
          <Icon name="spark" size={14} />
        </span>
        {streaming ? (
          <AgentProgress label={running ? `${running.label}${running.detail ? ` · ${running.detail}` : ""}` : writing ? "Writing the answer" : "Thinking"} since={since} className={s.actProgress} />
        ) : (
          <span className={s.actSummary}>
            Agent activity · {reads}
            {failed ? ` · ${failed} did not answer` : ""}
            {ms !== undefined && ms > 0 ? ` · ${formatElapsed(ms)}` : ""}
          </span>
        )}
        <Icon name="chevron" size={14} className={s.actChev} />
      </button>
      {open ? (
        <ol id={regionId} className={s.steps} aria-label="Data Brace AI read for this answer">
          {steps.map((st) => (
            <StepRow key={st.id} step={st} />
          ))}
        </ol>
      ) : null}
      {streaming ? (
        <span className="sr-only" role="status">
          {running ? running.label : writing ? "Writing the answer" : "Thinking"}
        </span>
      ) : null}
    </div>
  );
}
