"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon } from "../Icon";
import { contextFromPath, OPEN_EVENT, openBraceAi, preloadPanel, type OpenRequest } from "./bus";

const AskPanel = dynamic(() => import("./AskPanel"), { ssr: false });

/**
 * Mounted once in the layout when Brace AI is on. It only listens: the panel
 * (and its markdown renderer) loads on the first open, then stays mounted so
 * the conversation survives navigation.
 */
export function AskBraceHost() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [req, setReq] = useState<(OpenRequest & { n: number }) | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<OpenRequest>).detail ?? {};
      setReq((r) => ({ ...detail, n: (r?.n ?? 0) + 1 }));
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    // Warm the chunk once the page is idle, so the first open is instant.
    const idle = typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(preloadPanel, { timeout: 4000 }) : null;
    return () => {
      window.removeEventListener(OPEN_EVENT, onOpen);
      if (idle !== null) window.cancelIdleCallback(idle);
    };
  }, []);

  return (
    <>
      {/* Phones: the header has no room, so the way in is a thumb-reach button above the tab bar
          (higher on the terminal, whose Buy/Sell bar sits there). */}
      {open ? null : (
        <button
          type="button"
          className="ai-fab"
          data-raised={path?.startsWith("/trade") ? "" : undefined}
          onClick={() => {
            const context = contextFromPath(window.location.pathname);
            openBraceAi(context ? { context, label: context.kind === "market" ? context.symbol : "This event" } : { context: null });
          }}
          aria-label="Ask Brace AI"
        >
          <Icon name="spark" size={20} />
        </button>
      )}
      {req ? <AskPanel open={open} request={req} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** The header's way in: picks up the page it is on (an event, a market) as context. */
export function AskBraceButton() {
  return (
    <button
      type="button"
      className="ai-launch"
      onClick={() => {
        const context = contextFromPath(window.location.pathname);
        openBraceAi(context ? { context, label: context.kind === "market" ? context.symbol : "This event" } : { context: null });
      }}
      onPointerEnter={preloadPanel}
      onFocus={preloadPanel}
      aria-label="Ask Brace AI"
      title="Ask Brace AI about markets, events and liq odds"
    >
      <Icon name="spark" size={16} />
      <span className="ai-launch-label">Ask AI</span>
    </button>
  );
}

/** "Ask Brace AI about this" on an event or market page; with a prompt, it waits in the input for the user to send. */
export function AskAbout({
  context,
  label,
  prompt,
  children = "Ask Brace AI",
  className,
  data,
}: Pick<OpenRequest, "context" | "label" | "prompt"> & { children?: React.ReactNode; className?: string; data?: Record<`data-${string}`, string> }) {
  return (
    <button type="button" className={className ?? "btn btn-sm ai-about"} onClick={() => openBraceAi({ context, label, prompt })} onPointerEnter={preloadPanel} onFocus={preloadPanel} {...data}>
      <Icon name="spark" size={15} />
      {children}
    </button>
  );
}
