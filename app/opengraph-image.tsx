import { ImageResponse } from "next/og";
import { C, Frame, OG_SIZE, bandColor, ogOptions } from "./_og/frame";
import { demoView } from "./_lib/data";
import { fmtMultiple, fmtProb } from "./_lib/format";

export const alt = "Brace: the odds the print liquidates you";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  const x = demoView().exposures[0]!;
  const o = x.odds[0]!;
  return new ImageResponse(
    (
      <Frame eyebrow="Game day for your whole book">
        <div style={{ display: "flex", fontSize: 76, fontWeight: 600, letterSpacing: -3, lineHeight: 1.04, maxWidth: 900 }}>
          Know the odds the print liquidates you.
        </div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 20, marginTop: 34, fontSize: 30, color: C.text2 }}>
          <span style={{ display: "flex", fontSize: 64, fontWeight: 600, color: bandColor(o.withEvent) }}>{fmtProb(o.withEvent)}</span>
          <span style={{ display: "flex" }}>
            SOL 20x long through {x.event.phrase} vs {fmtProb(o.quiet)} on a quiet day ({fmtMultiple(o.withEvent, o.quiet)})
          </span>
        </div>
      </Frame>
    ),
    await ogOptions(),
  );
}
