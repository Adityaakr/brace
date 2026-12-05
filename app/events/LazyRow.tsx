"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { rowDetail } from "./actions";
import s from "./events.module.css";

/**
 * A calendar row as a disclosure whose analysis loads the first time it is
 * opened (one server render of that row), so the list ships only its summary
 * lines. A row opened before hydration loads on mount; if the server cannot
 * answer, the row still links to the event page.
 */
export function LazyRow({ id, lev, className, href, title, summary }: { id: string; lev: string; className: string; href: string; title: string; summary: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [detail, setDetail] = useState<ReactNode>(null);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();
  const asked = useRef(false);

  const load = () => {
    if (asked.current) return;
    asked.current = true;
    setFailed(false);
    start(async () => {
      try {
        const d = await rowDetail(id, lev);
        if (d) setDetail(d);
        else setFailed(true);
      } catch {
        asked.current = false;
        setFailed(true);
      }
    });
  };

  useEffect(() => {
    if (ref.current?.open) load();
    // Mount only: later opens come through onToggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <details ref={ref} className={className} onToggle={(e) => e.currentTarget.open && load()}>
      {summary}
      {detail ?? (
        <div className={s.detail} aria-busy={pending || !failed}>
          <p className={s.loading}>
            {failed ? "The analysis did not load." : "Loading the analysis…"}{" "}
            <Link href={href} className="link" prefetch={false} aria-label={`Open the event: ${title}`}>
              Open the event →
            </Link>
          </p>
        </div>
      )}
    </details>
  );
}
