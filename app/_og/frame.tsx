/**
 * Shared look for every Open Graph card (1200×630, rendered by next/og), in
 * the product's own type: Instrument Sans, Instrument Serif italic for the one
 * emphasised word, JetBrains Mono for numbers (static woff subsets in
 * ./fonts, OFL; Satori reads woff, not woff2). Satori supports a flexbox
 * subset only: every element with children sets display:flex, and colours
 * are literal (no CSS variables).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ReactNode } from "react";
import { band } from "../_lib/format";
import { HEADLINE } from "../_lib/headline";

export const OG_SIZE = { width: 1200, height: 630 };

export const C = {
  bg: "#0b0b0c",
  surface: "#141416",
  line: "#2a2a2e",
  text: "#f4f4f5",
  text2: "#a1a1aa",
  text3: "#71717a",
  accent: "#9d93ff",
  brand: "#f4f4f5",
  onBrand: "#0b0b0c",
  calm: "#5bbf8e",
  watch: "#e6b54a",
  danger: "#f5803e",
  critical: "#f0545c",
};

export const SANS = "Instrument Sans";
export const SERIF = "Instrument Serif";
export const MONO = "JetBrains Mono";

const FONT_DIR = join(process.cwd(), "app/_og/fonts");
type Weight = 400 | 500 | 600;
const FILES: { name: string; file: string; weight: Weight; style: "normal" | "italic" }[] = [
  { name: SANS, file: "instrument-sans-latin-400-normal.woff", weight: 400, style: "normal" },
  { name: SANS, file: "instrument-sans-latin-600-normal.woff", weight: 600, style: "normal" },
  { name: SERIF, file: "instrument-serif-latin-400-italic.woff", weight: 400, style: "italic" },
  { name: MONO, file: "jetbrains-mono-latin-500-normal.woff", weight: 500, style: "normal" },
];

let fonts: Promise<{ name: string; data: Buffer; weight: Weight; style: "normal" | "italic" }[]> | null = null;

/** ImageResponse options with Brace's fonts (read once per instance). Falls back to the default font if the files are missing. */
export async function ogOptions() {
  fonts ??= Promise.all(FILES.map(async (f) => ({ name: f.name, data: await readFile(join(FONT_DIR, f.file)), weight: f.weight, style: f.style }))).catch(
    () => [],
  );
  const list = await fonts;
  return { ...OG_SIZE, ...(list.length ? { fonts: list } : {}) };
}

export function bandColor(p: number): string {
  return C[band(p)];
}

/** The braces mark: two braces in ink with the accent level line between them. */
export function Mark({ size = 40 }: { size?: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: size * 0.08, fontSize: size, fontWeight: 600, lineHeight: 1, color: C.text }}>
      <span style={{ display: "flex" }}>{"{"}</span>
      <span style={{ display: "flex", width: size * 0.32, height: size * 0.09, borderRadius: 2, background: C.accent }} />
      <span style={{ display: "flex" }}>{"}"}</span>
    </div>
  );
}

/** `line` is the right-hand footer: Brace's headline unless the card already leads with it. */
export function Frame({ eyebrow, children, footer, line = HEADLINE }: { eyebrow: string; children: ReactNode; footer?: ReactNode; line?: string | null }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        background: C.bg,
        color: C.text,
        padding: "52px 64px 48px",
        fontFamily: SANS,
        borderTop: `6px solid ${C.accent}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <Mark />
          <div style={{ display: "flex", fontSize: 34, fontWeight: 600, letterSpacing: -1 }}>Brace</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 24, color: C.text2 }}>
          <span style={{ display: "flex", width: 22, height: 2, background: C.accent }} />
          {eyebrow}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center" }}>{children}</div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          paddingTop: 22,
          borderTop: `1px solid ${C.line}`,
          fontSize: 20,
          color: C.text3,
        }}
      >
        {footer ?? <div style={{ display: "flex" }}>Phoenix perps on Solana</div>}
        {line ? <div style={{ display: "flex" }}>{line}</div> : null}
      </div>
    </div>
  );
}

/** A distribution bar over the four risk bands, widths by notional. */
export function BandBar({ bands }: { bands: { band: "calm" | "watch" | "danger" | "critical"; notional: number }[] }) {
  const total = bands.reduce((a, b) => a + b.notional, 0) || 1;
  return (
    <div style={{ display: "flex", width: "100%", height: 14, gap: 4 }}>
      {bands.map((b) => (
        <div key={b.band} style={{ display: "flex", width: `${Math.max(1.5, (b.notional / total) * 100)}%`, height: 14, borderRadius: 4, background: C[b.band] }} />
      ))}
    </div>
  );
}
