import { ImageResponse } from "next/og";
import { BandBar, C, Frame, MONO, SERIF, ogOptions } from "../_og/frame";
import { getBoardView, getUpcoming } from "../_lib/data";
import { BAND_LABEL, fmtAgo, fmtDayEt, fmtEt, fmtUsdCompact } from "../_lib/format";
import { requestNow } from "../_lib/time";

export const alt = "The public board: Phoenix open interest at risk into the next print";
export const contentType = "image/png";
export const size = { width: 1200, height: 630 };

/** Expected counts: two decimals under one, so 0.07 against 0.03 does not read as 0.1 against 0.0. */
const count = (x: number) => (x < 1 ? x.toFixed(2) : x.toFixed(1));

/**
 * The shareable board card: the headline number into the next release, and
 * the band split, from the same source /board shows for it (the published
 * snapshot, else the live venue scan), labelled with which and how old.
 */
export default async function Image() {
  const now = await requestNow();
  const [next] = await getUpcoming(now);
  const view = next ? await getBoardView(next.slug, now) : null;
  const live = view?.stats ?? null;
  const source = view
    ? view.source === "live"
      ? `Live scan of ${live!.wallets} wallets, ${live!.positions} positions · ${fmtAgo(new Date(view.at).toISOString(), now)}`
      : `Snapshot published ${fmtEt(new Date(view.at).toISOString())}`
    : null;
  return new ImageResponse(
    (
      <Frame eyebrow="Public board" footer={source ? <div style={{ display: "flex" }}>{source}</div> : undefined}>
        <div style={{ display: "flex", fontSize: 30, color: C.text2 }}>
          {next ? `Into ${next.phrase} · ${fmtDayEt(next.at)}, ${fmtEt(next.at)}` : "Before every scheduled print"}
        </div>
        {live ? (
          // A column, not a fragment: Satori lays a fragment's children out as a row.
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 22, marginTop: 18 }}>
              <span style={{ display: "flex", fontFamily: MONO, fontSize: 112, letterSpacing: -4, color: live.notionalAbove25 > 0 ? C.critical : C.calm }}>
                {live.notionalAbove25 > 0 ? fmtUsdCompact(live.notionalAbove25) : "$0"}
              </span>
              <span style={{ display: "flex", fontSize: 32, color: C.text2, maxWidth: 520, lineHeight: 1.25 }}>
                of {fmtUsdCompact(live.notional)} tracked open interest carries liq odds above 25%
              </span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 34 }}>
              <BandBar bands={live.bands} />
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 22, color: C.text3 }}>
                {live.bands.map((b) => (
                  <span key={b.band} style={{ display: "flex", gap: 8 }}>
                    <span style={{ display: "flex", color: C[b.band] }}>{BAND_LABEL[b.band]}</span>
                    <span style={{ display: "flex", fontFamily: MONO }}>{b.notional > 0 ? fmtUsdCompact(b.notional) : "$0"}</span>
                  </span>
                ))}
              </div>
              {live.expectedLiquidations !== undefined ? (
                <div style={{ display: "flex", fontSize: 24, color: C.text2, marginTop: 6 }}>
                  {count(live.expectedLiquidations)} liquidations expected through the window
                  {live.expectedLiquidationsQuiet !== undefined ? `, ${count(live.expectedLiquidationsQuiet)} on a quiet day` : ""}
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 18 }}>
            <div style={{ display: "flex", flexDirection: "column", fontSize: 72, fontWeight: 600, letterSpacing: -3, lineHeight: 1.05 }}>
              <span style={{ display: "flex" }}>How much of Phoenix is</span>
              <span style={{ display: "flex", gap: 18 }}>
                one print from
                <span style={{ display: "flex", fontFamily: SERIF, fontStyle: "italic", fontWeight: 400, letterSpacing: -1 }}>liquidation.</span>
              </span>
            </div>
            <div style={{ display: "flex", fontSize: 28, color: C.text2, marginTop: 22 }}>Published an hour before the release, scored after it.</div>
          </div>
        )}
      </Frame>
    ),
    await ogOptions(),
  );
}
