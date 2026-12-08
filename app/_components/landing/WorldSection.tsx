import Link from "next/link";
import { Suspense } from "react";
import { world } from "@/lib/world/client";
import { WorldRoundsServer } from "../world/WorldRoundsServer";
import { WorldRoundsWait } from "../world/WorldRoundsWait";
import { Head } from "./sections";
import s from "./landing.module.css";

/**
 * The landing page's venue section: World's live SOL Up/Down rounds, the
 * same card the trade page carries, so a visitor sees the venue Brace trades
 * on with live prices before signing in. Renders nothing without a World
 * key on the deployment.
 */
export function WorldSection() {
  if (!world().configured) return null;
  return (
    <section id="world" className={`page ${s.section}`} aria-labelledby="world-sec-h">
      <Head
        id="world-sec-h"
        tag="Trade on World"
        title="Trade the move itself, on World"
        sub="Brace trades on two venues: Phoenix for perps and World for prediction markets. World runs SOL, BTC, ETH, HYPE and XRP Up/Down rounds every 5 minutes, 15 minutes and hour, settled on Chainlink's 60-second average, plus event markets like the Fed decision. You sign in your own wallet; World's Lander lands it on Solana."
      />
      <Suspense fallback={<WorldRoundsWait asset="SOL" />}>
        <WorldRoundsServer asset="SOL" />
      </Suspense>
      <p className="small muted" style={{ marginTop: 12, textAlign: "center" }}>
        Every round is on the trade page next to the chart: <Link href="/trade/SOL">SOL</Link>, <Link href="/trade/BTC">BTC</Link>, <Link href="/trade/ETH">ETH</Link>,{" "}
        <Link href="/trade/HYPE">HYPE</Link>, <Link href="/trade/XRP">XRP</Link>.
      </p>
    </section>
  );
}
