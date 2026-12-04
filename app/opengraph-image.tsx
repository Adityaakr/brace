import { ImageResponse } from "next/og";
import { C, Frame, OG_SIZE, ogOptions } from "./_og/frame";

export const alt = "Brace: every trade has a next event. See the odds it liquidates you before you place it.";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return new ImageResponse(
    (
      <Frame eyebrow="Phoenix perps on Solana">
        <div style={{ display: "flex", fontSize: 84, fontWeight: 600, letterSpacing: -3, lineHeight: 1.04, maxWidth: 980 }}>Every trade has a next event.</div>
        <div style={{ display: "flex", marginTop: 34, fontSize: 36, color: C.text2, maxWidth: 940, lineHeight: 1.3 }}>
          See the odds it liquidates you before you place it.
        </div>
      </Frame>
    ),
    await ogOptions(),
  );
}
