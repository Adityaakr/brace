"use client";

import { useEffect, useState } from "react";
import type { Brief } from "@/lib/ai/brief";
import type { ChatContext } from "@/lib/ai/types";
import { BraceMark } from "../Brand";
import { openBraceAi } from "./bus";
import b from "./brief.module.css";

type State = { state: "ok"; brief: Brief & { askable?: boolean } } | { state: "error"; message: string };

/**
 * The Brace AI summary: written without a question, the moment the market,
 * release or hedge is on screen. The numbers are Brace's (odds, exposure,
 * modeled liq odds, hedge size); the model writes the sentences from them
 * (/api/ai/brief). While it loads the card keeps its size with a skeleton;
 * when Brace AI is off the same numbers show with Brace's own wording and a
 * line saying so. "Ask a follow-up" opens the full Brace AI panel on the
 * same context.
 */
export function BraceBrief({
  subject,
  context,
  label,
  prompt,
  className,
}: {
  /** "world:<ticker>" or "event:<event id>". */
  subject: string;
  context?: ChatContext;
  /** Chip label in the panel ("SOL", "Fed decision"). */
  label?: string;
  /** Offered first among the panel's suggestions. */
  prompt?: string;
  className?: string;
}) {
  const [nonce, setNonce] = useState(0);
  const key = `${subject}#${nonce}`;
  // The answer and the request it answers: anything else on screen is still loading.
  const [st, setSt] = useState<(State & { key: string }) | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/ai/brief?subject=${encodeURIComponent(subject)}`, { signal: ac.signal, cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as Brief & { error?: string; askable?: boolean };
        if (ac.signal.aborted) return;
        if (!r.ok || !j.summary) setSt({ state: "error", message: j.error ?? "Brace could not summarize this just now.", key });
        else setSt({ state: "ok", brief: j, key });
      })
      .catch(() => {
        if (!ac.signal.aborted) setSt({ state: "error", message: "Could not reach Brace. Check your connection.", key });
      });
    return () => ac.abort();
  }, [subject, key]);

  const loading = !st || st.key !== key;
  const brief = !loading && st.state === "ok" ? st.brief : null;
  return (
    <section className={`${b.brief} ${className ?? ""}`} aria-labelledby={`brief-${subject}`} aria-busy={loading} data-testid="brace-brief" data-state={loading ? "loading" : (brief?.state ?? "error")}>
      <div className={b.briefHead}>
        <BraceMark size={16} />
        <h3 id={`brief-${subject}`} className={b.briefTitle}>
          Brace AI summary
        </h3>
        <span className={b.briefMeta}>
          {brief ? (brief.state === "ai" ? `Written by Brace AI · ${ageOf(brief.generatedAt)}` : "Brace's numbers") : loading ? "Reading the market…" : ""}
        </span>
      </div>

      {loading ? (
        <div className={b.skel} aria-hidden="true">
          <span className="shimmer" />
          <span className="shimmer" />
          <span className="shimmer" />
        </div>
      ) : st.state === "error" ? (
        <div className={b.skel}>
          <p className={b.briefText} role="status">
            {st.message}
          </p>
          <button type="button" className={b.retry} onClick={() => setNonce((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : brief ? (
        <>
          <p className={`${b.briefText} swap`} data-testid="brace-brief-text">
            {brief.summary}
          </p>
          {brief.facts.length ? (
            <dl className={b.facts}>
              {brief.facts.slice(0, 6).map((f) => (
                <div key={f.label} className={b.fact} data-wide={f.wide ? "" : undefined}>
                  <dt>
                    {f.label}
                    {f.modeled ? <span className={b.modeled}>Modeled</span> : null}
                  </dt>
                  <dd>{f.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {brief.hedge.verdict === "hedges" && brief.hedge.buy ? (
            <p className={b.hedge} data-testid="brace-brief-hedge">
              Hedge: <b>{brief.hedge.buy}</b>
              {brief.hedge.payoutUsd !== null ? (
                <>
                  {" "}
                  to win <b className="num">${brief.hedge.payoutUsd.toLocaleString("en-US")}</b>
                </>
              ) : null}
              {brief.hedge.costUsd !== null ? (
                <>
                  {" "}
                  for about <b className="num">${brief.hedge.costUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })}</b>
                </>
              ) : null}
              . <span className="muted">{brief.hedge.note}</span>
            </p>
          ) : (
            <p className={b.hedge}>{brief.hedge.note}</p>
          )}
          {brief.risks.length ? (
            <ul className={b.risks} aria-label="Key risks">
              {brief.risks.slice(0, 3).map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          ) : null}
          {brief.state === "fallback" && brief.reason ? <p className={b.fallback}>{brief.reason}</p> : null}
          <div className={b.briefFoot}>
            <span>
              Sources:{" "}
              <span className={b.sources}>
                {brief.sources.map((s, i) => (
                  <span key={s.label}>
                    {i ? " · " : ""}
                    {s.url ? (
                      <a href={s.url} target={s.url.startsWith("/") ? undefined : "_blank"} rel={s.url.startsWith("/") ? undefined : "noreferrer"}>
                        {s.label}
                      </a>
                    ) : (
                      s.label
                    )}
                  </span>
                ))}
              </span>
            </span>
            {brief.askable ? (
              <button type="button" className={b.ask} onClick={() => openBraceAi({ context, label, prompt })} data-testid="brace-brief-ask">
                Ask a follow-up →
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}

function ageOf(at: number): string {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return s < 10 ? "just now" : s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`;
}
