"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { extractAddress } from "../_lib/format";
import s from "./address-form.module.css";

/**
 * Paste-an-address form. Accepts a bare key or anything containing one
 * (Solscan / Phoenix links), so a trader can paste straight from the tab
 * they already have open.
 */
export function AddressForm({ defaultValue = "", compact = false }: { defaultValue?: string; compact?: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(defaultValue);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const address = extractAddress(value);
    if (!address) {
      setError(value.trim() ? "That is not a Solana wallet address." : "Paste a wallet address first.");
      return;
    }
    setError(null);
    startTransition(() => router.push(`/w/${address}`));
  }

  return (
    <form onSubmit={onSubmit} className={s.form} data-compact={compact ? "" : undefined} noValidate>
      <label htmlFor="address" className="sr-only">
        Wallet address
      </label>
      <div className={s.field} data-invalid={error ? "" : undefined}>
        <svg className={s.icon} width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="6" width="18" height="13" rx="3" />
          <path d="M16 12.5h2M3 9.5h13.5a1.5 1.5 0 0 0 1.5-1.5V6" strokeLinecap="round" />
        </svg>
        <input
          id="address"
          name="address"
          aria-label="Wallet address"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          placeholder="Paste a Solana wallet address"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "address-error" : "address-hint"}
          className={`num ${s.input}`}
        />
        <button type="submit" disabled={pending} className={`btn btn-primary ${s.go}`}>
          {pending ? <span className={s.spinner} aria-label="Loading" /> : "Check odds"}
        </button>
      </div>
      <div className={s.under}>
        {error ? (
          <p id="address-error" role="alert" className={s.error}>
            {error}
          </p>
        ) : (
          <p id="address-hint" className="tiny faint">
            The Phoenix owner wallet. Read-only: nothing to sign, nothing to connect.
          </p>
        )}
        {compact ? null : (
          <Link href="/w/demo" className={`small ${s.demo}`}>
            No positions? Try the demo wallet →
          </Link>
        )}
      </div>
    </form>
  );
}
