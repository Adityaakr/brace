"use server";

/**
 * A calendar row's analysis, rendered on the server when the row is first
 * opened. Read-only: the id picks a calendar row (anything else answers
 * null) and the leverage is one of the four choices. Every input is the
 * page's own cached read, so an open costs one join, not a fetch.
 */
import { levOf } from "../_lib/eventinsight";
import { getHubRow } from "../_lib/eventshub";
import { RowDetail } from "./detail";

export async function rowDetail(id: string, lev: string) {
  if (typeof id !== "string" || id.length > 120 || !/^[\w.-]+$/.test(id)) return null;
  const now = Date.now();
  const h = await getHubRow(id, now);
  return h ? <RowDetail h={h} lev={levOf(lev)} now={now} /> : null;
}
