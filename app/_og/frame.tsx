/**
 * Shared look for every Open Graph card (1200×630, rendered by next/og), in
 * the site's own type and colours: Inter Tight for text and the wordmark,
 * Instrument Serif italic for the one emphasised word, JetBrains Mono for
 * numbers (static woff subsets in ./fonts, OFL; Satori reads woff, not woff2),
 * on the template's page colour, led by the Brace Markets lockup.
 * Satori supports a flexbox subset only: every element with children sets
 * display:flex, and colours are literal (no CSS variables).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ReactNode } from "react";
import { band } from "../_lib/format";
import { BRAND_NAME, MARK_ASPECT, markDataUri } from "../_lib/brand";
import { HEADLINE } from "../_lib/headline";

export const OG_SIZE = { width: 1200, height: 630 };

/** The dark theme's tokens of app/globals.css as literals (white at 64% and 50% flattened onto the page colour). A shared card cannot follow a reader's theme, so cards are always dark. */
export const C = {
  bg: "#0d0c10",
  surface: "#16151a",
  line: "#2a2930",
  text: "#ffffff",
  text2: "#a8a8a9",
  text3: "#868688",
  accent: "#c39dff",
  /** Solana's gradient, purple to green (--grad-sol). */
  sol: "linear-gradient(90deg, #9945ff 0%, #5aa8f5 45%, #2ed3c6 70%, #14f195 100%)",
  brand: "#ffffff",
  onBrand: "#0d0c10",
  calm: "#58cf6e",
  watch: "#eb9f2d",
  danger: "#ff8b73",
  critical: "#ff5b61",
};


export const SANS = "Inter Tight";
export const SERIF = "Instrument Serif";
export const MONO = "JetBrains Mono";

const FONT_DIR = join(process.cwd(), "app/_og/fonts");
type Weight = 400 | 500 | 600;
const FILES: { name: string; file: string; weight: Weight; style: "normal" | "italic" }[] = [
  { name: SANS, file: "inter-tight-latin-400-normal.woff", weight: 400, style: "normal" },
  { name: SANS, file: "inter-tight-latin-500-normal.woff", weight: 500, style: "normal" },
  { name: SANS, file: "inter-tight-latin-600-normal.woff", weight: 600, style: "normal" },
  { name: SERIF, file: "instrument-serif-latin-400-italic.woff", weight: 400, style: "italic" },
  { name: MONO, file: "jetbrains-mono-latin-500-normal.woff", weight: 500, style: "normal" },
];

let fonts: Promise<{ name: string; data: Buffer; weight: Weight; style: "normal" | "italic" }[]> | null = null;

/** ImageResponse options with the cards' fonts (read once per instance). Falls back to the default font if the files are missing. */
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

const MARK_SRC = markDataUri({ tone: "dark" });

/** The lockup, as in the site header: the mark, then "Brace Markets" in one ink. */
export function Wordmark({ size = 44 }: { size?: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: Math.round(size * 0.4) }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- Satori draws <img>, not next/image */}
      <img src={MARK_SRC} width={Math.round(size * 0.86 * MARK_ASPECT)} height={Math.round(size * 0.86)} alt="" />
      <div style={{ display: "flex", fontSize: Math.round(size * 0.78), fontWeight: 600, letterSpacing: -0.9, color: C.text }}>
        {BRAND_NAME}
      </div>
    </div>
  );
}

/** `line` is the right-hand footer: the headline unless the card already leads with it. */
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
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Wordmark />
        <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 24, color: C.text2 }}>
          <span style={{ display: "flex", width: 22, height: 2, backgroundImage: C.sol }} />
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
        {footer ?? <div style={{ display: "flex" }}>Phoenix perps · World markets · Solana</div>}
        {line ? <div style={{ display: "flex" }}>{line}</div> : null}
      </div>
    </div>
  );
}

/**
 * A distribution bar over the four risk bands, widths by notional. Shares
 * grow from a zero basis, so the bar always fits its row (an empty band
 * keeps a sliver, so all four colours read) whatever the split.
 */
export function BandBar({ bands }: { bands: { band: "calm" | "watch" | "danger" | "critical"; notional: number }[] }) {
  const total = bands.reduce((a, b) => a + b.notional, 0) || 1;
  return (
    <div style={{ display: "flex", width: "100%", height: 14, gap: 4 }}>
      {bands.map((b) => (
        <div key={b.band} style={{ display: "flex", flexGrow: Math.max(0.015, b.notional / total), flexBasis: 0, height: 14, borderRadius: 4, background: C[b.band] }} />
      ))}
    </div>
  );
}
