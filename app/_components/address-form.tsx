"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { parseAddress } from "@/lib/phoenix/address";

export function AddressForm({ defaultValue = "" }: { defaultValue?: string }) {
  const router = useRouter();
  const [value, setValue] = useState(defaultValue);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const address = parseAddress(value);
    if (!address) {
      setError("That is not a Solana wallet address.");
      return;
    }
    setError(null);
    startTransition(() => router.push(`/w/${address}`));
  }

  return (
    <form onSubmit={onSubmit} className="flex w-full flex-col gap-2" noValidate>
      <label htmlFor="address" className="text-sm text-muted">
        Wallet address
      </label>
      <div className="flex w-full flex-col gap-2 sm:flex-row">
        <input
          id="address"
          name="address"
          aria-label="Wallet address"
          autoComplete="off"
          spellCheck={false}
          inputMode="text"
          placeholder="Paste a Solana wallet (Phoenix owner)"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "address-error" : undefined}
          className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-4 py-3 font-mono text-sm outline-none focus:border-accent"
        />
        <button
          type="submit"
          disabled={pending}
          className="rounded-lg bg-accent px-5 py-3 font-semibold text-black disabled:opacity-60"
        >
          {pending ? "Loading…" : "Brace"}
        </button>
      </div>
      {error ? (
        <p id="address-error" role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </form>
  );
}
