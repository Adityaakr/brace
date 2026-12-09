/**
 * The stats tables' database: the same Postgres as the Brace store (Railway
 * project brace-storage), through the same pool (lib/receipts/store-pg.ts
 * sharedPool). With no database configured (local files, CI) every stats
 * write is a no-op and every read answers `null`, so pages and routes render
 * without one.
 */
import type postgres from "postgres";
import { sharedPool } from "@/lib/receipts/store-pg";

export type Sql = postgres.Sql;

let override: Sql | null | undefined;

/** The database URL stats use, or "" (none): BRACE_DATABASE_URL, then DATABASE_URL, unless BRACE_STORE picks another backend. */
export function statsDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
  const pick = env.BRACE_STORE?.trim().toLowerCase();
  if (pick && pick !== "postgres") return "";
  return env.BRACE_DATABASE_URL?.trim() || env.DATABASE_URL?.trim() || "";
}

/** The migrated pool, or null when this deployment has no database. */
export async function statsDb(): Promise<Sql | null> {
  if (override !== undefined) return override;
  const url = statsDatabaseUrl();
  return url ? sharedPool(url) : null;
}

/** Test hook: a database (or null for "none"); undefined restores the environment's. */
export function setStatsDbForTests(sql: Sql | null | undefined): void {
  override = sql;
}
