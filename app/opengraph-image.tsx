import { ImageResponse } from "next/og";
import { HEADLINE, SITE_TITLE } from "./_lib/headline";
import { C, Frame, OG_SIZE, ogOptions } from "./_og/frame";

export const alt = SITE_TITLE;
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return new ImageResponse(
    (
      <Frame eyebrow="Phoenix perps · World markets · Solana" line={null} footer={<div style={{ display: "flex" }}>Free and self-custodial</div>}>
        <div style={{ display: "flex", fontSize: 84, fontWeight: 600, letterSpacing: -3, lineHeight: 1.04, maxWidth: 1000 }}>{HEADLINE}</div>
        <div style={{ display: "flex", marginTop: 34, fontSize: 36, color: C.text2, maxWidth: 940, lineHeight: 1.3 }}>
          The next event on the chart and its liq odds on the ticket.
        </div>
      </Frame>
    ),
    await ogOptions(),
  );
}
