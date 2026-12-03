"use client";

import { useState } from "react";
import { Icon } from "../Icon";

/**
 * Filters a server-rendered table by symbol or name without re-rendering it:
 * rows carry `data-q`, and typing toggles `hidden` on them. No row data ships
 * to the client.
 */
export function RowFilter({ target, placeholder }: { target: string; placeholder: string }) {
  const [q, setQ] = useState("");
  function apply(v: string) {
    setQ(v);
    const needle = v.trim().toLowerCase();
    const rows = document.querySelectorAll<HTMLElement>(`#${target} [data-q]`);
    let shown = 0;
    rows.forEach((r) => {
      const hit = !needle || (r.dataset.q ?? "").includes(needle);
      r.hidden = !hit;
      if (hit) shown++;
    });
    const empty = document.getElementById(`${target}-empty`);
    if (empty) empty.hidden = shown > 0;
  }
  return (
    <label className="filter">
      <Icon name="search" size={16} />
      <span className="sr-only">Filter markets</span>
      <input type="search" value={q} onChange={(e) => apply(e.target.value)} placeholder={placeholder} autoComplete="off" spellCheck={false} />
    </label>
  );
}
