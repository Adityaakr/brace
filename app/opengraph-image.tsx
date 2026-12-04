import { ImageResponse } from "next/og";
import { C, Frame, OG_SIZE, ogOptions } from "./_og/frame";

export const alt = "Brace: trade Solana perps with every event priced in";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return new ImageResponse(
    (
      <Frame eyebrow="Phoenix perps on Solana">
        <div style={{ display: "flex", fontSize: 76, fontWeight: 600, letterSpacing: -3, lineHeight: 1.04, maxWidth: 940 }}>
          Trade perps with every event priced in.
        </div>
        <div style={{ display: "flex", marginTop: 34, fontSize: 30, color: C.text2, maxWidth: 940, lineHeight: 1.3 }}>
          Crypto, stocks, FX and commodities. The Fed, CPI, earnings and unlocks on one calendar, the crowd&apos;s odds, and the liq odds each one puts on your
          positions.
        </div>
      </Frame>
    ),
    await ogOptions(),
  );
}
