"use client";

import Link from "next/link";
import { Fragment, useMemo } from "react";
import { parseMarkdown, type Block, type Inline } from "@/lib/ai/markdown";
import s from "./ai.module.css";

/**
 * An answer's markdown as React elements (lib/ai/markdown parses it; links
 * there are already checked). While the answer streams, the live mark (the Brace star) sits at
 * the end of the last line, so the reader sees where the text is growing.
 */

function InlineView({ nodes, onNav }: { nodes: Inline[]; onNav: () => void }) {
  return (
    <>
      {nodes.map((n, i) => {
        switch (n.k) {
          case "text":
            return <Fragment key={i}>{n.v}</Fragment>;
          case "b":
            return (
              <strong key={i}>
                <InlineView nodes={n.c} onNav={onNav} />
              </strong>
            );
          case "i":
            return (
              <em key={i}>
                <InlineView nodes={n.c} onNav={onNav} />
              </em>
            );
          case "code":
            return <code key={i}>{n.v}</code>;
          case "link":
            return n.external ? (
              <a key={i} href={n.href} target="_blank" rel="noopener noreferrer nofollow">
                <InlineView nodes={n.c} onNav={onNav} />
              </a>
            ) : (
              <Link key={i} href={n.href} prefetch={false} onClick={onNav}>
                <InlineView nodes={n.c} onNav={onNav} />
              </Link>
            );
        }
      })}
    </>
  );
}

const Caret = () => <span className={`live-dot ${s.caret}`} aria-hidden="true" />;

/** While streaming, a last line that is only a list or table marker ("- ", "2.", "|") waits for its text. */
const PARTIAL = /\n[ \t]*(?:[-*+]|\d+[.)]|\|[\s|:-]*)[ \t]*$/;

export function Markdown({ text, onNav, streaming = false }: { text: string; onNav: () => void; streaming?: boolean }) {
  const shown = streaming ? text.replace(PARTIAL, "") : text;
  const blocks = useMemo<Block[]>(() => parseMarkdown(shown), [shown]);
  const last = blocks.length - 1;
  return (
    <div className={s.md}>
      {blocks.map((b, i) => {
        const caret = streaming && i === last;
        if (b.k === "p")
          return (
            <p key={i}>
              <InlineView nodes={b.c} onNav={onNav} />
              {caret ? <Caret /> : null}
            </p>
          );
        if (b.k === "table")
          return (
            <Fragment key={i}>
              <div className={s.tableWrap}>
                <table>
                  <thead>
                    <tr>
                      {b.head.map((c, j) => (
                        <th key={j}>
                          <InlineView nodes={c} onNav={onNav} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, j) => (
                      <tr key={j}>
                        {r.map((c, k) => (
                          <td key={k}>
                            <InlineView nodes={c} onNav={onNav} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {caret ? <Caret /> : null}
            </Fragment>
          );
        const L = b.k === "ol" ? "ol" : "ul";
        return (
          <L key={i}>
            {b.items.map((it, j) => (
              <li key={j}>
                <InlineView nodes={it} onNav={onNav} />
                {caret && j === b.items.length - 1 ? <Caret /> : null}
              </li>
            ))}
          </L>
        );
      })}
      {streaming && last < 0 ? <Caret /> : null}
    </div>
  );
}
