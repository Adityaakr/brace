import { ImageResponse } from "next/og";
import { parseAddress } from "@/lib/phoenix/address";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";
import { C, Wordmark, bandColor, ogOptions } from "../../../../_og/frame";
import { fmtDayEt, fmtEt, fmtLev, fmtProb, shortAddr } from "../../../../_lib/format";
import { walletOdds } from "../../../../_lib/walletOdds";
import { ACTION_HEADERS } from "../../../../_lib/blink";

export const maxDuration = 20;
const SIZE = 640;
const limit = rateLimiter(60, 60_000);

/**
 * GET /api/actions/odds/image[?wallet=]: the Blink's square icon. With a
 * wallet, its worst position's hold-through odds through the next release;
 * without, the pitch. PNG, CDN-cached like the card.
 */
export async function GET(request: Request) {
  if (!limit(clientKey(request.headers))) return new Response("Too many requests", { status: 429, headers: { "access-control-allow-origin": ACTION_HEADERS["access-control-allow-origin"], "retry-after": "60", "cache-control": "no-store" } });
  const raw = new URL(request.url).searchParams.get("wallet");
  const address = raw ? parseAddress(raw) : null;
  const w = address ? await walletOdds(address, Date.now()) : null;
  const top = w?.lines.find((l) => l.hold !== null && l.event) ?? null;
  const opts = await ogOptions();
  const frame = (body: React.ReactNode, foot: string) => (
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: C.bg, color: C.text, padding: "40px 44px", fontFamily: "Inter Tight" }}>
      <Wordmark size={34} />
      <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center" }}>{body}</div>
      <div style={{ display: "flex", fontSize: 20, color: C.text3, borderTop: `1px solid ${C.line}`, paddingTop: 16 }}>{foot}</div>
    </div>
  );
  const img = top
    ? frame(
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 14, fontSize: 40, fontWeight: 600 }}>
            <span style={{ display: "flex" }}>{top.symbol}</span>
            <span style={{ display: "flex", fontSize: 26, color: top.side === "long" ? C.calm : C.critical, textTransform: "uppercase" }}>{top.side}</span>
            <span style={{ display: "flex", fontSize: 30, color: C.text3 }}>{fmtLev(top.leverage)}</span>
          </div>
          <div style={{ display: "flex", fontSize: 148, fontWeight: 600, letterSpacing: -6, color: bandColor(top.hold!), marginTop: 6 }}>{fmtProb(top.hold!)}</div>
          <div style={{ display: "flex", fontSize: 28, color: C.text2 }}>liq odds through the {top.event!.short}</div>
          <div style={{ display: "flex", fontSize: 24, color: C.text3, marginTop: 10 }}>
            {fmtDayEt(new Date(top.event!.releaseAt).toISOString())} {fmtEt(new Date(top.event!.releaseAt).toISOString())} · window {fmtProb(top.window ?? 0)} · quiet {fmtProb(top.quiet ?? 0)}
          </div>
        </div>,
        `${shortAddr(address!)} · modeled odds, not advice`,
      )
    : frame(
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 64, fontWeight: 600, letterSpacing: -2, lineHeight: 1.05 }}>Your liq odds through the next release</div>
          <div style={{ display: "flex", fontSize: 28, color: C.text2, marginTop: 18 }}>Phoenix perps through the Fed, CPI and jobs. Cut or hedge in one tap.</div>
        </div>,
        "Brace · modeled odds, not advice",
      );
  return new ImageResponse(img, {
    ...opts,
    width: SIZE,
    height: SIZE,
    headers: {
      "access-control-allow-origin": ACTION_HEADERS["access-control-allow-origin"],
      // The pitch is the same for everyone: a day. A wallet's card: a minute, and
      // never cached when Phoenix did not answer (it would pin the wrong icon).
      "cache-control": !address ? "public, s-maxage=86400" : w?.phoenix === "down" ? "no-store" : "public, s-maxage=60, stale-while-revalidate=300",
    },
  });
}
