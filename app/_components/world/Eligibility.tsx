"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { COUNTRY_CODES, searchCountries, type CountryOption } from "@/lib/markets/countries";
import { countryName, WORLD_RESTRICTED } from "@/lib/markets/geo";
import e from "./eligibility.module.css";

/** The last country confirmed on this device, to prefill the picker (the signed cookie is the real record). */
const KEY = "brace:residence";

function remembered(): string | null {
  try {
    const v = localStorage.getItem(KEY);
    return v && /^[A-Z]{2}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * World is not open everywhere, and its terms make Brace ask: the visitor's
 * country of residence, once, before the first World buy. A searchable
 * select (type a name or a code), a confirmation, and one button. Brace keeps
 * the answer in a signed cookie (/api/markets/attest), so the step does not
 * come back on this device; the country is prefilled if it ever does.
 *
 * Countries World does not serve stay in the list, marked, so a resident
 * finds theirs and reads why there is no buy, instead of guessing.
 */
export function Eligibility({ onDone, autoFocus = false }: { onDone: (country: string) => void; autoFocus?: boolean }) {
  const options = useMemo<CountryOption[]>(
    () => COUNTRY_CODES.map((code) => ({ code, name: countryName(code) })).sort((a, b) => a.name.localeCompare(b.name, "en")),
    [],
  );
  // Rendered only after the trader presses buy, so the device's last answer can be read right away.
  const [code, setCode] = useState<string | null>(() => (typeof window === "undefined" ? null : remembered()));
  const [query, setQuery] = useState(() => (code ? countryName(code) : ""));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();

  useEffect(() => {
    if (autoFocus) input.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  const matches = useMemo(() => searchCountries(options, code && query === countryName(code) ? "" : query, 300), [options, query, code]);
  const restricted = code !== null && WORLD_RESTRICTED.has(code);

  const choose = (o: CountryOption) => {
    setCode(o.code);
    setQuery(o.name);
    setOpen(false);
    setErr(null);
  };

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  async function submit() {
    if (!code || !confirm || restricted || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/markets/attest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ country: code, confirm: true }),
      });
      if (!r.ok) {
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        setErr(j.error ?? "Could not save that. Try again.");
        return;
      }
      try {
        localStorage.setItem(KEY, code);
      } catch {
        /* private mode: the cookie still holds it */
      }
      onDone(code);
    } catch {
      setErr("Could not reach Brace. Check your connection.");
    } finally {
      setBusy(false);
    }
  }

  const listId = `${id}-list`;
  return (
    <form
      className={e.elig}
      data-testid="world-eligibility"
      onSubmit={(ev) => {
        ev.preventDefault();
        void submit();
      }}
    >
      <div className={e.eligHead}>
        <strong>Where do you live?</strong>
        <span className={e.flag}>Asked once on this device</span>
      </div>
      <div className={e.combo}>
        <input
          ref={input}
          className={e.comboInput}
          role="combobox"
          aria-label="Country of residence"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && matches[active] ? `${id}-${matches[active].code}` : undefined}
          placeholder="Search your country"
          autoComplete="country-name"
          spellCheck={false}
          value={query}
          onChange={(ev) => {
            setQuery(ev.target.value);
            setCode(null);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(ev) => {
            if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
              ev.preventDefault();
              setOpen(true);
              const n = matches.length || 1;
              setActive((a) => (a + (ev.key === "ArrowDown" ? 1 : -1) + n) % n);
            } else if (ev.key === "Enter" && open && matches[active]) {
              ev.preventDefault();
              choose(matches[active]);
            } else if (ev.key === "Escape" && open) {
              ev.preventDefault();
              ev.stopPropagation();
              setOpen(false);
            }
          }}
        />
        {open ? (
          <ul ref={list} id={listId} className={e.list} role="listbox" aria-label="Countries">
            {matches.length ? (
              matches.map((o, i) => (
                <li
                  key={o.code}
                  id={`${id}-${o.code}`}
                  data-i={i}
                  role="option"
                  aria-selected={i === active}
                  className={e.opt}
                  onMouseDown={(ev) => {
                    ev.preventDefault();
                    choose(o);
                  }}
                  onMouseEnter={() => setActive(i)}
                >
                  <span>{o.name}</span>
                  <span className={e.flag}>{WORLD_RESTRICTED.has(o.code) ? "World not offered" : o.code}</span>
                </li>
              ))
            ) : (
              <li className={e.opt} role="option" aria-selected={false} aria-disabled="true">
                No country matches “{query}”
              </li>
            )}
          </ul>
        ) : null}
      </div>
      {restricted ? (
        <p className={e.bad} role="alert">
          World does not serve residents of {countryName(code)}, so Brace cannot offer this buy. Prices stay visible.
        </p>
      ) : (
        <label className={e.check}>
          <input type="checkbox" checked={confirm} onChange={(ev) => setConfirm(ev.target.checked)} />
          <span>I live in {code ? countryName(code) : "this country"} and am not a restricted person under World&apos;s terms.</span>
        </label>
      )}
      <div className={e.row}>
        <button className="btn btn-sm btn-primary" type="submit" disabled={!code || !confirm || restricted || busy}>
          {busy ? "Saving…" : "Confirm and continue"}
        </button>
        {err ? (
          <p className={e.bad} role="alert">
            {err}
          </p>
        ) : null}
      </div>
    </form>
  );
}
