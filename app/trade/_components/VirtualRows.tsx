"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * Fixed-height windowed list: renders only the rows in view (plus overscan),
 * so a 2,000-fill history costs the same as 20. Calls `onEnd` near the bottom
 * to page in more.
 */
export function VirtualRows<T>({
  rows,
  rowHeight,
  render,
  className,
  overscan = 8,
  onEnd,
  footer,
}: {
  rows: readonly T[];
  rowHeight: number;
  render: (row: T, index: number) => ReactNode;
  className?: string;
  overscan?: number;
  onEnd?: () => void;
  footer?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 400 });

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    let raf = 0;
    const read = () => {
      raf = 0;
      setView({ top: el.scrollTop, height: el.clientHeight });
      if (onEnd && el.scrollTop + el.clientHeight > el.scrollHeight - rowHeight * 6) onEnd();
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    read();
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [onEnd, rowHeight]);

  const first = Math.max(0, Math.floor(view.top / rowHeight) - overscan);
  const last = Math.min(rows.length, Math.ceil((view.top + view.height) / rowHeight) + overscan);
  const items: ReactNode[] = [];
  for (let i = first; i < last; i++) items.push(render(rows[i]!, i));

  return (
    <div ref={box} className={className} style={{ overflowY: "auto", overscrollBehavior: "contain", minHeight: 0 }}>
      <div style={{ height: rows.length * rowHeight, position: "relative" }}>
        <div style={{ position: "absolute", top: first * rowHeight, left: 0, right: 0 }}>{items}</div>
      </div>
      {footer}
    </div>
  );
}
