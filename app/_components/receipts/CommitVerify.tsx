"use client";

import { useState } from "react";
import { sha256Hex } from "@/lib/receipts/commit-core";
import c from "./commit.module.css";

type Check = { label: string; ok: boolean | null; detail?: string };

interface Props {
  eventId: string;
  sha256: string;
  signer: string;
  releaseAt: number;
}

/**
 * Verify in the browser: download the committed JSON, hash it here with
 * WebCrypto, and compare with the hash Brace recorded and with the memo
 * Solana holds, then check the block landed before the release.
 */
export function CommitVerify({ eventId, sha256, signer, releaseAt }: Props) {
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [busy, setBusy] = useState(false);
  const payloadUrl = `/api/receipts/${eventId}/committed?sha=${sha256}`;

  async function verify() {
    setBusy(true);
    const out: Check[] = [];
    try {
      const text = await fetch(payloadUrl).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))));
      const local = await sha256Hex(text);
      out.push({ label: "The committed JSON hashes, in your browser, to the recorded hash", ok: local === sha256, detail: local });
      const j = (await fetch(`/api/receipts/${eventId}/commitment?chain=1`, { cache: "no-store" }).then((r) => r.json())) as {
        chain?: { found: boolean; sha256: string | null; blockTime: number | null; feePayer: string | null; error: string | null };
      };
      const ch = j.chain;
      out.push({ label: "Solana's memo carries the same hash", ok: ch?.found ? ch.sha256 === local : null, detail: ch?.error ?? undefined });
      out.push({
        label: "The block landed before the release",
        ok: ch?.blockTime ? ch.blockTime < releaseAt : null,
        detail: ch?.blockTime ? `${Math.round((releaseAt - ch.blockTime) / 60_000)} min before` : undefined,
      });
      out.push({ label: "Paid by Brace's commit key", ok: ch?.feePayer ? ch.feePayer === signer : null, detail: ch?.feePayer ?? undefined });
    } catch (err) {
      out.push({ label: "Could not download the committed JSON", ok: false, detail: err instanceof Error ? err.message : String(err) });
    }
    setChecks(out);
    setBusy(false);
  }

  return (
    <div className="stack" style={{ "--gap": "8px" } as React.CSSProperties}>
      <div className="row wrap" style={{ "--gap": "10px" } as React.CSSProperties}>
        <button type="button" className="btn btn-sm" onClick={verify} disabled={busy} data-testid="commit-verify">
          {busy ? "Verifying…" : checks ? "Verify again" : "Verify"}
        </button>
        <a className="small link" href={payloadUrl} target="_blank" rel="noreferrer">
          Committed JSON ↗
        </a>
      </div>
      {checks ? (
        <ul className={c.checks} aria-live="polite" data-testid="commit-checks">
          {checks.map((k) => (
            <li key={k.label}>
              <span className={k.ok === null ? c.wait : k.ok ? c.ok : c.no} aria-label={k.ok === null ? "unknown" : k.ok ? "pass" : "fail"}>
                {k.ok === null ? "…" : k.ok ? "✓" : "✗"}
              </span>
              <span>
                {k.label}
                {k.detail ? <span className={`tiny faint ${c.hash}`}> · {k.detail}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="tiny faint" style={{ margin: 0 }}>
          Or by hand: <code>curl -s {`<this site>${payloadUrl}`} | shasum -a 256</code> and compare with the memo on Solscan.
        </p>
      )}
    </div>
  );
}
