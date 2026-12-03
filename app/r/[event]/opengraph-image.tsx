import { ImageResponse } from "next/og";
import { C, Frame, OG_SIZE, bandColor } from "../../_og/frame";
import { getReceipt } from "../../_lib/data";
import { fmtDayEt, fmtLev, fmtMove, fmtProb } from "../../_lib/format";

export const alt = "Brace receipt: quoted liq odds against what happened";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ event: string }> }) {
  const { event: slug } = await params;
  const res = await getReceipt(slug);
  if (!res || !res.ok) {
    return new ImageResponse(
      (
        <Frame eyebrow="Receipt">
          <div style={{ display: "flex", fontSize: 64, fontWeight: 800 }}>Quoted vs what happened</div>
        </Frame>
      ),
      size,
    );
  }
  const r = res.data;
  const settled = r.state === "settled";
  return new ImageResponse(
    (
      <Frame
        eyebrow={res.sample ? "Receipt · sample layout" : settled ? "Receipt · settled" : "Receipt · pending"}
        footer={
          <div style={{ display: "flex" }}>
            {r.summary.positions} positions · expected {(r.summary.meanQuoted * r.summary.positions).toFixed(1)} touches · touched{" "}
            {Math.round(r.summary.touchedShare * r.summary.positions)}
          </div>
        }
      >
        <div style={{ display: "flex", alignItems: "baseline", gap: 20 }}>
          <span style={{ display: "flex", fontSize: 64, fontWeight: 800, letterSpacing: -2 }}>{r.event.title}</span>
          <span style={{ display: "flex", fontSize: 28, color: C.text3 }}>{fmtDayEt(r.event.at)}</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 24 }}>
          {r.lines.slice(0, 4).map((l, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", fontSize: 30, padding: "10px 0", borderBottom: `2px solid ${C.line}` }}>
              <span style={{ display: "flex", gap: 12, flex: 1 }}>
                <b>{l.market}</b> <span style={{ color: C.text3 }}>{l.side} {fmtLev(l.leverage)}</span>
              </span>
              <span style={{ display: "flex", width: 200, justifyContent: "flex-end", color: bandColor(l.quoted), fontWeight: 800 }}>{fmtProb(l.quoted)}</span>
              <span style={{ display: "flex", width: 220, justifyContent: "flex-end", marginRight: 40, color: l.realizedMove < 0 ? C.critical : C.calm }}>{fmtMove(l.realizedMove)}</span>
              <span
                style={{
                  display: "flex",
                  padding: "4px 14px",
                  borderRadius: 999,
                  fontSize: 22,
                  fontWeight: 700,
                  color: l.touched ? C.critical : C.calm,
                  background: l.touched ? "rgba(255,61,110,0.16)" : "rgba(92,200,174,0.12)",
                }}
              >
                {l.touched ? "TOUCHED" : "HELD"}
              </span>
            </div>
          ))}
        </div>
      </Frame>
    ),
    size,
  );
}
