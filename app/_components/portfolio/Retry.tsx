"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

/** Ask the server for this page again (its Phoenix reads retry); disabled while that render is on its way. */
export function RetryButton({ label = "Retry now" }: { label?: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  return (
    <button type="button" className="btn btn-sm" onClick={() => start(() => router.refresh())} disabled={busy} data-testid="history-retry">
      {busy ? "Retrying…" : label}
    </button>
  );
}
