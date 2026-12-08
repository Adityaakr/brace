import { ImageResponse } from "next/og";
import { HEADLINE_SECOND, HERO_HEADLINE, SITE_TITLE, SUBLINE } from "./_lib/headline";
import { C, Frame, OG_SIZE, ogOptions } from "./_og/frame";

export const alt = SITE_TITLE;
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return new ImageResponse(
    (
      <Frame eyebrow="Phoenix perps · World markets · Solana" line={null} footer={<div style={{ display: "flex" }}>Free and self-custodial</div>}>
        {/* The hero's two lines, one row each (Satori lays fragments out as a row: wrap them in a column). */}
        <div style={{ display: "flex", flexDirection: "column", fontSize: 84, fontWeight: 600, letterSpacing: -3, lineHeight: 1.04 }}>
          <div style={{ display: "flex" }}>{HERO_HEADLINE.first}</div>
          <div style={{ display: "flex" }}>{HEADLINE_SECOND}</div>
        </div>
        <div style={{ display: "flex", marginTop: 30, fontSize: 32, color: C.text2, maxWidth: 960, lineHeight: 1.3 }}>{SUBLINE}</div>
      </Frame>
    ),
    await ogOptions(),
  );
}
