import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Countdown } from "../_components/Countdown";
import { Icon } from "../_components/Icon";
import { getUpcoming } from "../_lib/data";
import { fmtDayEt, fmtEt } from "../_lib/format";
import { requestNow } from "../_lib/time";
import { AlertsForBook } from "./AlertsForBook";
import s from "./alerts.module.css";

export const metadata: Metadata = {
  title: "Alerts",
  description: "A heads-up before each print when a position's liq odds cross your line: browser push, email or Telegram.",
};

const HOW = [
  {
    icon: "bell" as const,
    title: "Before, not after",
    body: "One ping an hour before the release, another 15 minutes out. Time enough to add margin, cut size or hedge.",
  },
  {
    icon: "target" as const,
    title: "Only past your line",
    body: "Pick 2%, 5% or 10% liq odds. Brace re-quotes the book at send time and stays quiet when nothing crosses it.",
  },
  {
    icon: "bolt" as const,
    title: "One tap to act",
    body: "Each alert links straight to the Neutralize ticket for the position at risk. You sign; Brace never holds keys.",
  },
];

export default function AlertsPage() {
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Alerts</span>
          <h1>
            A heads-up before the print, <span className="dim">not a post-mortem after it.</span>
          </h1>
          <p>
            Pick how long before each release, and the liq-odds line that matters to you. Brace re-quotes the book and pings you only if a position
            crosses it. Browser push, email or Telegram; no account.
          </p>
        </div>
      </header>

      <div className={s.grid}>
        <div className={s.main}>
          <AlertsForBook />
          <Suspense fallback={<div className="card" style={{ minHeight: 280 }} aria-busy="true" />}>
            <NextPings />
          </Suspense>
        </div>
        <ul className={s.how}>
          {HOW.map((h) => (
            <li key={h.title} className={`card ${s.howCard}`}>
              <span className={s.howIcon} aria-hidden="true">
                <Icon name={h.icon} size={20} />
              </span>
              <h2 className={s.howTitle}>{h.title}</h2>
              <p className="small muted">{h.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** The real slate: when an opted-in book would hear from Brace next. */
async function NextPings() {
  const now = await requestNow();
  const events = (await getUpcoming(now)).slice(0, 5);
  if (!events.length) return null;
  return (
    <section className={`card ${s.pings}`} aria-labelledby="pings-h">
      <div className={s.pingsHead}>
        <h2 id="pings-h" className={s.howTitle}>
          When you would hear from Brace
        </h2>
        <Link href="/events" className="link small">
          Full calendar
        </Link>
      </div>
      <ol className={s.pingList}>
        {events.map((e) => (
          <li key={e.slug}>
            <Link href={`/e/${e.slug}`} className={s.ping}>
              <span className={s.pingEv}>
                <span>{e.title}</span>
                <span className="tiny faint num">
                  {fmtDayEt(e.at)} · {fmtEt(e.at)}
                </span>
              </span>
              <span className={s.pingWhen}>
                <span className="tiny faint">Release in</span>
                <span className="num">
                  <Countdown to={e.at} serverNow={now} />
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
      <p className="tiny faint">Pings go out at your chosen lead before each release, and only when a position crosses your line.</p>
    </section>
  );
}
