/**
 * Cross-request cache for server components: the calendar changes when a date
 * is corrected or this week's consensus moves, so 5 minutes is plenty.
 *
 * Callers pass windows relative to now; the window is widened to whole hours
 * before it becomes the cache key, so every request in the same hour shares
 * one entry instead of missing on a millisecond-different key.
 */
import { cacheLife, cacheTag } from "next/cache";
import { liveCalendar } from "./index";
import type { CalendarQuery, CalendarRow } from "./types";

const HOUR = 3_600_000;

export async function cachedCalendar(q: CalendarQuery = {}): Promise<CalendarRow[]> {
  return calendarFor({
    ...q,
    ...(q.from !== undefined ? { from: Math.floor(q.from / HOUR) * HOUR } : {}),
    ...(q.to !== undefined ? { to: Math.ceil(q.to / HOUR) * HOUR } : {}),
  });
}

async function calendarFor(q: CalendarQuery): Promise<CalendarRow[]> {
  "use cache: remote";
  cacheLife({ stale: 60, revalidate: 300, expire: 3600 });
  cacheTag("calendar");
  return liveCalendar(q);
}
