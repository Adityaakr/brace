/**
 * A calendar row as the EventDef the odds engine takes: its own kind when the
 * engine models it, else "other" (the generic release jump). Shared by the
 * event pages (app/_lib/eventrisk.ts), alerts and the receipts loop, so every
 * surface prices a row the same way.
 */
import type { EventDef, EventKind } from "@/lib/types";
import type { CalendarRow } from "./types";

const MODELED: Partial<Record<CalendarRow["kind"], EventKind>> = { jobs: "jobs", cpi: "cpi", fomc: "fomc", pce: "pce", gdp: "gdp", earnings: "earnings" };

/** The engine kind for a calendar row. */
export function engineKind(row: CalendarRow): EventKind {
  return MODELED[row.kind] ?? "other";
}

/** The symbol an earnings, unlock or lockup row is about, if any. */
export function rowSymbol(row: CalendarRow): string | undefined {
  return row.kind === "earnings" || row.kind === "unlock" || row.kind === "lockup" || row.kind === "expiry" ? row.moves.symbols[0] : undefined;
}

/** A calendar row as the EventDef the odds engine takes. */
export function defForRow(row: CalendarRow): EventDef {
  return {
    id: row.eventId ?? row.id,
    kind: engineKind(row),
    title: row.title,
    short: row.short,
    releaseAt: row.at,
    sourceZone: "America/New_York",
    source: row.source,
    moves: row.moves.classes,
    ...(rowSymbol(row) ? { symbol: rowSymbol(row) } : {}),
    ...(row.note ? { note: row.note } : {}),
  };
}
