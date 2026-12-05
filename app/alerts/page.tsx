import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Countdown } from "../_components/Countdown";
import { Icon } from "../_components/Icon";
import { getUpcoming } from "../_lib/data";
import { fmtDayEt, fmtEt } from "../_lib/format";
import { requestNow } from "../_lib/time";
import { alertEvents } from "@/lib/alerts/events";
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
    body: "Pick 2%, 5%, 10% or your own line, in the window or holding through it. Brace re-quotes the book at send time and stays quiet when nothing crosses it.",
  },
  {
    icon: "bolt" as const,
    title: "One tap to act",
    body: "Each alert links straight to the Neutralize ticket for the position at risk. You sign; Brace never holds keys.",
  },
];

export default function AlertsPage({ searchParams }: PageProps<"/alerts">) {
  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>Alerts</h1>
          <p>
            A heads-up before the release, not a post-mortem after it. Pick how early and the liq-odds line that matters; Brace re-quotes your
            positions and pings you only when one crosses it, by browser push, email or Telegram.
          </p>
        </div>
      </header>

      <div className={s.grid}>
        <div className={s.main}>
          <Suspense fallback={<div className="card" style={{ minHeight: 320 }} aria-busy="true" />}>
            <BookAlerts searchParams={searchParams} />
          </Suspense>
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

/** The rule card, prefilled from `?e=<event>` ("Alert me before it" on an event). */
async function BookAlerts({ searchParams }: Pick<PageProps<"/alerts">, "searchParams">) {
  const [sp, now] = await Promise.all([searchParams, requestNow()]);
  const { events } = alertEvents(now);
  const titles = Object.fromEntries(events.map((e) => [e.id, e.short]));
  const wanted = typeof sp.e === "string" ? events.find((e) => e.id === sp.e && e.releaseAt > now) : undefined;
  const event = wanted ? { id: wanted.id, title: wanted.title, short: wanted.short, at: wanted.releaseAt } : null;
  return <AlertsForBook event={event} titles={titles} />;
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
