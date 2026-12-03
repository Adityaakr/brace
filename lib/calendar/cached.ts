/**
 * Cross-request cache for server components: the calendar changes when a date
 * is corrected or this week's consensus moves, so 5 minutes is plenty.
 */
import { cacheLife, cacheTag } from "next/cache";
import { liveCalendar } from "./index";
import type { CalendarQuery, CalendarRow } from "./types";

export async function cachedCalendar(q: CalendarQuery = {}): Promise<CalendarRow[]> {
  "use cache";
  cacheLife({ stale: 60, revalidate: 300, expire: 3600 });
  cacheTag("calendar");
  return liveCalendar(q);
}
