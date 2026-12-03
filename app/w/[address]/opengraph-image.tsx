import { ImageResponse } from "next/og";
import { C, Frame, OG_SIZE, bandColor, ogOptions } from "../../_og/frame";
import { getWalletView } from "../../_lib/data";
import { fmtDayEt, fmtEt, fmtLev, fmtProb, shortAddr } from "../../_lib/format";
import { phaseOf } from "../../_lib/phase";
import { requestNow } from "../../_lib/time";

export const alt = "Liq odds for this wallet's Phoenix positions";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  const now = await requestNow();
  const res = await getWalletView(decodeURIComponent(address), now);
  const name = address === "demo" ? "Demo wallet" : shortAddr(decodeURIComponent(address));
  if (!res.ok || res.data.wallet.positions.length === 0) {
    return new ImageResponse(
      (
        <Frame eyebrow={name}>
          <div style={{ display: "flex", fontSize: 64, fontWeight: 600, letterSpacing: -2 }}>Liq odds for every event on the slate</div>
          <div style={{ display: "flex", fontSize: 30, color: C.text2, marginTop: 20 }}>Jobs, the Fed and CPI against each Phoenix position.</div>
        </Frame>
      ),
      await ogOptions(),
    );
  }
  const { exposures } = res.data;
  const x = exposures.find((e) => phaseOf(e.event, now) !== "done") ?? exposures[0]!;
  const top = x.odds.slice(0, 3);
  const pos = res.data.wallet.positions;
  return new ImageResponse(
    (
      <Frame eyebrow={name}>
        <div style={{ display: "flex", fontSize: 30, color: C.text2 }}>
          {x.event.title} · {fmtDayEt(x.event.at)} {fmtEt(x.event.at)}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 20 }}>
          {top.map((o) => {
            const p = pos.find((q) => q.market === o.market && q.side === o.side);
            return (
              <div
                key={`${o.market}${o.side}`}
                style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 24px", background: C.surface, border: `2px solid ${C.line}`, borderRadius: 18 }}
              >
                <div style={{ display: "flex", alignItems: "baseline", gap: 16, fontSize: 38, fontWeight: 600 }}>
                  <span style={{ display: "flex" }}>{o.market}</span>
                  <span style={{ display: "flex", fontSize: 24, color: o.side === "long" ? C.calm : C.critical, textTransform: "uppercase" }}>{o.side}</span>
                  <span style={{ display: "flex", fontSize: 28, color: C.text3 }}>{p ? fmtLev(p.leverage) : ""}</span>
                </div>
                <div style={{ display: "flex", alignItems: "baseline", gap: 18 }}>
                  <span style={{ display: "flex", fontSize: 54, fontWeight: 600, color: bandColor(o.withEvent) }}>{fmtProb(o.withEvent)}</span>
                  <span style={{ display: "flex", fontSize: 24, color: C.text3 }}>vs {fmtProb(o.quiet)} quiet</span>
                </div>
              </div>
            );
          })}
        </div>
      </Frame>
    ),
    await ogOptions(),
  );
}
