import { ImageResponse } from "next/og";
import { C, Frame, OG_SIZE, ogOptions } from "../../_og/frame";
import { getBoard, getEvent } from "../../_lib/data";
import { fmtDayEt, fmtEt, fmtIst, fmtUsdCompact } from "../../_lib/format";

export const alt = "The public board: open interest riding into the print";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ event: string }> }) {
  const { event: slug } = await params;
  const e = await getEvent(slug);
  const board = e ? await getBoard(slug) : null;
  return new ImageResponse(
    (
      <Frame eyebrow="Public board">
        <div style={{ display: "flex", fontSize: 72, fontWeight: 600, letterSpacing: -3 }}>{e?.title ?? "This week's slate"}</div>
        {e ? (
          <div style={{ display: "flex", fontSize: 30, color: C.text2, marginTop: 10 }}>
            {fmtDayEt(e.at)} · {fmtEt(e.at)} · {fmtIst(e.at)}
          </div>
        ) : null}
        {board?.sample && e ? (
          <div style={{ display: "flex", fontSize: 30, color: C.text2, marginTop: 34, maxWidth: 900 }}>
            The board publishes an hour before the release: how much Phoenix open interest carries liq odds above 25% into it.
          </div>
        ) : null}
        {board && !board.sample && e ? (
          <div style={{ display: "flex", alignItems: "baseline", gap: 20, marginTop: 34 }}>
            <span style={{ display: "flex", fontSize: 84, fontWeight: 600, color: C.critical }}>{fmtUsdCompact(board.data.notionalAbove25)}</span>
            <span style={{ display: "flex", fontSize: 30, color: C.text2, maxWidth: 640 }}>of tracked open interest carries liq odds above 25% into {e.phrase}</span>
          </div>
        ) : null}
      </Frame>
    ),
    await ogOptions(),
  );
}
