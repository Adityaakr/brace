/**
 * Shared look for every Open Graph card (1200×630, rendered by next/og).
 * Satori supports a flexbox subset only: every element with children sets
 * display:flex, and colours are literal (no CSS variables).
 */
import type { ReactNode } from "react";
import { band } from "../_lib/format";

export const OG_SIZE = { width: 1200, height: 630 };

export const C = {
  bg: "#07090c",
  surface: "#10151c",
  line: "#212a35",
  text: "#e8eef5",
  text2: "#a7b3c1",
  text3: "#6e7b8b",
  brand: "#c8ff3d",
  onBrand: "#0a0d02",
  calm: "#5cc8ae",
  watch: "#f2c14e",
  danger: "#ff7a45",
  critical: "#ff3d6e",
};

export function bandColor(p: number): string {
  return C[band(p)];
}

export function Mark({ size = 44 }: { size?: number }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        borderRadius: size * 0.25,
        background: C.brand,
        color: C.onBrand,
        fontSize: size * 0.62,
        fontWeight: 800,
      }}
    >
      {"{}"}
    </div>
  );
}

export function Frame({ eyebrow, children, footer }: { eyebrow: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        background: C.bg,
        backgroundImage: `radial-gradient(circle at 0% 0%, rgba(255,61,110,0.16), transparent 45%), radial-gradient(circle at 100% 100%, rgba(200,255,61,0.08), transparent 40%)`,
        color: C.text,
        padding: "52px 64px",
        fontFamily: "sans-serif",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <Mark />
          <div style={{ display: "flex", fontSize: 34, fontWeight: 800, letterSpacing: -1 }}>Brace</div>
        </div>
        <div style={{ display: "flex", fontSize: 22, color: C.text3, letterSpacing: 3, textTransform: "uppercase" }}>{eyebrow}</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center" }}>{children}</div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 20, color: C.text3 }}>
        {footer ?? <div style={{ display: "flex" }}>Modeled liq odds for Phoenix perps · read-only · no login</div>}
        <div style={{ display: "flex", padding: "6px 12px", border: `2px dashed ${C.line}`, borderRadius: 8, letterSpacing: 2 }}>MODELED</div>
      </div>
    </div>
  );
}
