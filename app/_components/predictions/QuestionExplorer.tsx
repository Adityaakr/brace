"use client";

/**
 * Filters and sorts the question list in place. The rows are server-rendered
 * and arrive as `rows[].node`; this component only decides which show and in
 * what order, so it ships a few hundred bytes of logic, not the rows' markup.
 *
 * Switching animates with the View Transitions API where the browser has it
 * (each row carries its own `view-transition-name`, so rows glide to their new
 * place) and is instant elsewhere or with reduced motion. The topic is kept
 * in `?topic=` (shareable), and `#t-<topic>` links from older pages still land
 * on their topic. A `#q-<id>` link to a filtered-out row clears the filter and
 * opens the row.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import x from "./explorer.module.css";

export interface ExplorerRow {
  id: string;
  topic: string;
  /** Lower-cased title, headline and outcome labels, for the search box. */
  text: string;
  closesAt: number | null;
  volume: number;
  /** Absolute 24 h change, or -1 without history. */
  move: number;
  node: ReactNode;
}

type Sort = "soon" | "volume" | "move";
const SORTS: { id: Sort; label: string }[] = [
  { id: "soon", label: "Resolving soonest" },
  { id: "volume", label: "Most traded" },
  { id: "move", label: "Biggest 24 h move" },
];

/**
 * Run a list change as a view transition. Rows carry a transition name only
 * for the length of it (`data-vt` on the list), so the route-level transition
 * (app/template.tsx) still moves the page as one piece.
 */
function transition(update: () => void) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
  const list = document.getElementById("q-list");
  if (!doc.startViewTransition || !list || matchMedia("(prefers-reduced-motion: reduce)").matches) return update();
  list.dataset.vt = "";
  const vt = doc.startViewTransition(() => flushSync(update));
  vt.finished.finally(() => delete list.dataset.vt);
}

export function QuestionExplorer({ rows, topics }: { rows: ExplorerRow[]; topics: { topic: string; label: string; count: number }[] }) {
  const [topic, setTopic] = useState<string>("all");
  const [sort, setSort] = useState<Sort>("soon");
  const [q, setQ] = useState("");

  // The URL's topic, once on load (?topic=fed); #t-fed anchors are handled with the hash below.
  useEffect(() => {
    const t = new URLSearchParams(location.search).get("topic");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the URL once after hydration; the server render shows every topic.
    if (t && topics.some((x) => x.topic === t)) setTopic(t);
  }, [topics]);

  const pick = useCallback((t: string) => {
    transition(() => setTopic(t));
    const u = new URL(location.href);
    if (t === "all") u.searchParams.delete("topic");
    else u.searchParams.set("topic", t);
    if (/^#t-/.test(u.hash)) u.hash = "";
    history.replaceState(history.state, "", u);
  }, []);

  // "#q-<id>" (Resolving next): make sure the row is shown, then open it.
  useEffect(() => {
    const open = () => {
      // "#t-<topic>" ("+3 more at 1:00 PM"): show that topic and bring the list into view.
      const t = /^#t-(.+)$/.exec(location.hash)?.[1];
      if (t && topics.some((x) => x.topic === t)) {
        setQ("");
        transition(() => setTopic(t));
        document.getElementById("questions")?.scrollIntoView({ block: "start" });
        return;
      }
      const id = /^#q-(.+)$/.exec(location.hash)?.[1];
      if (!id) return;
      const row = rows.find((r) => r.id === id);
      if (!row) return;
      setTopic("all");
      setQ("");
      // Two frames: the cleared filter has committed and laid out by then.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const el = document.getElementById(`q-${id}`);
          const det = el?.querySelector("details");
          if (det) det.open = true;
          el?.scrollIntoView({ block: "center" });
        }),
      );
    };
    open();
    addEventListener("hashchange", open);
    return () => removeEventListener("hashchange", open);
  }, [rows, topics]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = rows.filter((r) => (topic === "all" || r.topic === topic) && (!needle || r.text.includes(needle)));
    if (sort === "volume") return [...list].sort((a, b) => b.volume - a.volume);
    if (sort === "move") return [...list].sort((a, b) => b.move - a.move);
    return list; // server order: soonest first within each topic, topics in calendar order
  }, [rows, topic, sort, q]);

  return (
    <>
      <div className={x.controls}>
        <div className={x.chips} role="radiogroup" aria-label="Topic">
          <Chip on={topic === "all"} onClick={() => pick("all")} label="All" count={rows.length} />
          {topics.map((t) => (
            <Chip key={t.topic} on={topic === t.topic} onClick={() => pick(t.topic)} label={t.label} count={t.count} />
          ))}
        </div>
        <div className={x.tools}>
          <label className={x.search}>
            <span className="sr-only">Search questions</span>
            <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M11 18.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15ZM20.5 20.5l-4-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <input type="search" placeholder="Search questions" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <label className={x.sort}>
            <span className="sr-only">Sort by</span>
            <select value={sort} onChange={(e) => transition(() => setSort(e.target.value as Sort))}>
              {SORTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className={x.listHead} aria-hidden="true">
        <span>Venues</span>
        <span>Question</span>
        <span>Favourite</span>
        <span>24 h</span>
        <span>7 days</span>
        <span>Traded</span>
        <span>Perps it moves · 20x</span>
        <span>Resolves</span>
      </div>
      <ol id="q-list" className={`stagger ${x.list}`} aria-live="polite">
        {shown.map((r) => (
          <li key={r.id} id={`q-${r.id}`} style={{ "--vt": `q-${r.id}` } as React.CSSProperties}>
            {r.node}
          </li>
        ))}
      </ol>
      {!shown.length ? <p className={x.empty}>No question matches. Try another topic or clear the search.</p> : null}
    </>
  );
}

function Chip({ on, onClick, label, count }: { on: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button type="button" role="radio" aria-checked={on} className={`press ${x.chip}`} data-on={on ? "" : undefined} onClick={onClick}>
      {label}
      <span className={x.chipN}>{count}</span>
    </button>
  );
}
