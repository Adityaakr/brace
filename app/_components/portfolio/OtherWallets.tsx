"use client";

import { useEffect, useState } from "react";
import { selectWallet, useAuth } from "@/lib/auth/store";
import { PHOENIX_API } from "@/lib/phoenix/api";
import { usd } from "@/lib/terminal/format";
import { stateSummary } from "./figures";
import s from "./portfolio.module.css";

type Info = { s: "checking" } | { s: "ok"; positions: number; equity: number; active: boolean } | { s: "failed" };

async function readSummary(address: string): Promise<Info> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 9_000);
  try {
    // The trader's browser first (like the account itself), then Brace's server copy.
    for (const url of [`${PHOENIX_API}/v1/trader/state/${address}`, `/api/portfolio/state?owner=${encodeURIComponent(address)}`]) {
      try {
        const r = await fetch(url, { cache: "no-store", signal: ac.signal });
        if (!r.ok) continue;
        const j = (await r.json()) as { state?: unknown };
        const sum = stateSummary(url.startsWith("/") ? j.state : j);
        if (sum) return { s: "ok", ...sum };
      } catch {
        /* try the next source */
      }
    }
    return { s: "failed" };
  } finally {
    clearTimeout(t);
  }
}

/**
 * The signed-in trader's other wallets (the Brace wallet made at email
 * sign-in, a linked Phantom or Solflare), each with what it holds on
 * Phoenix, and one tap to show it. A trader whose positions sit in a wallet
 * other than the active one sees where they are instead of an empty account.
 * Renders nothing for a single-wallet user.
 */
export function OtherWallets({ current }: { current: string }) {
  const auth = useAuth();
  const others = auth.authenticated ? auth.wallets.filter((w) => w.address !== current) : [];
  const key = others.map((w) => w.address).join(",");
  const [info, setInfo] = useState<Record<string, Info>>({});
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!key) return;
    let alive = true;
    for (const address of key.split(",")) {
      void readSummary(address).then((i) => alive && setInfo((x) => ({ ...x, [address]: i })));
    }
    return () => {
      alive = false;
    };
  }, [key, round]);

  if (!others.length) return null;
  return (
    <section className={s.others} aria-label="Your other wallets" data-testid="other-wallets">
      <span className="tiny faint">Your other wallets</span>
      <ul>
        {others.map((w) => {
          const i = info[w.address] ?? { s: "checking" };
          return (
            <li key={w.address}>
              <span className={s.otherName}>
                {w.name} <span className="num faint">{`${w.address.slice(0, 4)}…${w.address.slice(-4)}`}</span>
              </span>
              <span className="num small" data-testid="other-wallet-summary">
                {i.s === "checking"
                  ? "checking Phoenix…"
                  : i.s === "failed"
                    ? "could not check"
                    : !i.active
                      ? "no Phoenix account"
                      : `${i.positions} position${i.positions === 1 ? "" : "s"} · ${usd(i.equity)}`}
              </span>
              {i.s === "failed" ? (
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRound((n) => n + 1)}>
                  Retry
                </button>
              ) : null}
              <button type="button" className="btn btn-sm" onClick={() => selectWallet(w.address)} data-testid="other-wallet-show">
                Show this wallet
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
