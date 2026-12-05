import { landedBeforeRelease } from "@/lib/receipts/commit-core";
import type { Commitment } from "@/lib/receipts/commit";
import { fmtDayEt, fmtEt } from "../../_lib/format";
import { CommitVerify } from "./CommitVerify";
import c from "./commit.module.css";

const SEAL: Record<Commitment["state"], string> = {
  confirmed: "Committed on Solana",
  sent: "Committing on Solana…",
  failed: "Solana commitment failed",
  expired: "Solana commitment did not land",
};

/**
 * The frozen quotes' commitment on a receipt: when it landed, the hash, a
 * Solscan link and the Verify button. Shows the honest state when the send
 * is pending or failed, and notes a commitment that covers an earlier
 * snapshot than the one scored.
 */
export function Committed({ commitment: k, snapshotAt }: { commitment: Commitment; snapshotAt: string | null }) {
  // The chain's block time when known; else when Brace saw it confirm (never earlier than the block).
  const landedAt = k.state === "confirmed" ? (k.blockTime ?? k.confirmedAt) : null;
  const proves = landedBeforeRelease(k);
  const lead = landedAt !== null ? Math.round((k.releaseAt - landedAt) / 60_000) : null;
  const stale = snapshotAt !== null && Date.parse(snapshotAt) !== k.takenAt;
  const iso = (ms: number) => new Date(ms).toISOString();
  return (
    <section className={c.commit} aria-label="Solana commitment" data-testid="commitment">
      <div className={c.head}>
        <span className={c.seal} data-state={k.state === "confirmed" && !proves ? "failed" : k.state}>
          {proves ? "✓ " : ""}
          {k.state === "confirmed" && !proves ? "Landed on Solana after the release" : SEAL[k.state]}
        </span>
        {landedAt !== null ? (
          <span className="small muted num">
            {fmtDayEt(iso(landedAt))} {fmtEt(iso(landedAt))}
            {lead !== null && lead > 0 ? ` · ${lead} min before the release` : ""}
          </span>
        ) : null}
        <a className="small link" href={k.explorer} target="_blank" rel="noreferrer">
          View on Solscan ↗
        </a>
      </div>
      <p className="tiny muted" style={{ margin: 0 }}>
        {k.state === "confirmed" && !proves
          ? `The hash of the ${k.lines.toLocaleString("en-US")} quotes frozen at ${fmtEt(iso(k.takenAt))} reached Solana only after the print, so it does not prove they were fixed before it.`
          : `The ${k.lines.toLocaleString("en-US")} quotes frozen at ${fmtEt(iso(k.takenAt))} were hashed (SHA-256 of their canonical JSON) and the hash written to Solana in a memo before the print, so they cannot have been edited after it.`}
      </p>
      <p className={c.hash} title="SHA-256">
        sha256 {k.sha256}
      </p>
      {stale ? <p className="tiny faint">This commitment covers an earlier snapshot than the one scored here.</p> : null}
      {proves ? <CommitVerify eventId={k.eventId} sha256={k.sha256} signer={k.signer} releaseAt={k.releaseAt} /> : null}
      {k.error && k.state !== "confirmed" ? <p className="tiny faint">{k.error}</p> : null}
    </section>
  );
}
