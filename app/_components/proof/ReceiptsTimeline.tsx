import Link from "next/link";
import { landedBeforeRelease } from "@/lib/receipts/commit-core";
import { Countdown } from "../Countdown";
import { getCommitment, getReceipt, getSlate } from "../../_lib/data";
import { fmtDayEt, fmtEt } from "../../_lib/format";
import { requestNow } from "../../_lib/time";
import b from "./board.module.css";

type Stage = "untracked" | "awaiting" | "frozen" | "live" | "settled";
const STAGE_LABEL: Record<Stage, string> = {
  untracked: "Before receipts",
  awaiting: "Snapshot ahead",
  frozen: "Quotes frozen",
  live: "In the window",
  settled: "Scored",
};

/**
 * The live record on a line: the last releases and the next ones, each with
 * where its receipt stands (quotes frozen, hash on Solana, scored) and a link
 * to it and to the Solana transaction. Read from the receipts store at request
 * time; a release before the receipts loop existed says so.
 */
export async function ReceiptsTimeline() {
  const now = await requestNow();
  const slate = await getSlate();
  const past = slate.filter((e) => Date.parse(e.windowEnd) <= now).slice(-5);
  const ahead = slate.filter((e) => Date.parse(e.windowEnd) > now).slice(0, 4);
  const rows = await Promise.all(
    [...past, ...ahead].map(async (e) => {
      const r = await getReceipt(e.slug).catch(() => null);
      const real = r && r.ok && r.data.lines.length ? r.data : null;
      const k = real ? await getCommitment(e.slug).catch(() => null) : null;
      const over = Date.parse(e.windowEnd) <= now;
      const stage: Stage = real ? (real.state === "settled" ? "settled" : real.state === "live" ? "live" : "frozen") : over ? "untracked" : "awaiting";
      return { e, real, k, stage, onChain: !!(k && landedBeforeRelease(k)) };
    }),
  );
  const scored = rows.filter((x) => x.stage === "settled");
  const nextIdx = rows.findIndex((x) => Date.parse(x.e.windowEnd) > now);
  return (
    <div className={b.timeline}>
      <ol className={b.track} style={{ "--count": rows.length } as React.CSSProperties}>
        {rows.map(({ e, real, k, stage, onChain }, i) => {
          const s = real?.summary;
          return (
            <li key={e.slug} data-stage={stage} data-next={i === nextIdx ? "" : undefined}>
              <span className={b.node} aria-hidden="true" />
              <Link href={`/r/${e.slug}`} className={b.stop}>
                <span className="num tiny faint">{fmtDayEt(e.at)}</span>
                <strong>{e.short}</strong>
                <span className={b.stage}>{STAGE_LABEL[stage]}</span>
                {s && s.touched !== null ? (
                  <span className="num tiny">
                    {s.touched} touched / {s.expectedTouches.toFixed(1)} expected
                  </span>
                ) : s ? (
                  <span className="num tiny muted">{s.positions.toLocaleString("en-US")} positions quoted</span>
                ) : stage === "awaiting" && i === nextIdx ? (
                  <span className="tiny muted">
                    Freezes in <Countdown to={new Date(Date.parse(e.at) - 3_600_000).toISOString()} serverNow={now} className="num" />
                  </span>
                ) : stage === "awaiting" ? (
                  <span className="num tiny faint">{fmtEt(e.at)}</span>
                ) : (
                  <span className="tiny faint">no quotes frozen</span>
                )}
              </Link>
              {k ? (
                <a href={k.explorer} target="_blank" rel="noreferrer" className={b.chain} data-ok={onChain ? "" : undefined} title={`SHA-256 ${k.sha256} · ${k.cluster}`}>
                  {onChain ? "On Solana before the release ↗" : `${k.state} ↗`}
                </a>
              ) : null}
            </li>
          );
        })}
      </ol>
      <p className="tiny faint">
        {scored.length
          ? `${scored.length} of these releases scored live.`
          : "No live release has been scored yet: the releases before the receipts loop started have no frozen quotes, so there is nothing to score, and none is invented."}{" "}
        Receipts store, read {new Date(now).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "America/New_York" })} ET.
      </p>
    </div>
  );
}
