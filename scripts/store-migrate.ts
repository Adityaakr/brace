/**
 * Set up the Postgres store and, optionally, copy a Vercel Blob store into it.
 *
 *   pnpm store:migrate                 # apply schema migrations to DATABASE_URL
 *   pnpm store:migrate --from-blob     # also copy every document under BRACE_BLOB_PREFIX
 *   pnpm store:migrate --from-blob --dry-run
 *
 * Reads DATABASE_URL (or BRACE_DATABASE_URL) and, for --from-blob,
 * BLOB_READ_WRITE_TOKEN from the environment. Prints keys and counts, never a
 * URL or token. Copying is idempotent: a key already in Postgres with the same
 * document is skipped, a different one is overwritten by the Blob copy only
 * with --overwrite (otherwise reported as a conflict).
 */
import { blobStore, safeKey } from "@/lib/receipts/store";
import { connect, migrate, postgresStore } from "@/lib/receipts/store-pg";

async function main() {
  const args = new Set(process.argv.slice(2));
  const url = process.env.BRACE_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("Set DATABASE_URL (or BRACE_DATABASE_URL).");
  const sql = await connect(url, { max: 4 });
  try {
    const applied = await migrate(sql);
    console.log(applied.length ? `migrations applied: ${applied.join(", ")}` : "schema up to date");
    if (!args.has("--from-blob")) return;
    if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error("--from-blob needs BLOB_READ_WRITE_TOKEN.");
    const dry = args.has("--dry-run");
    const overwrite = args.has("--overwrite");
    const from = blobStore();
    const to = postgresStore({ sql, safeKey });
    const keys = await from.list("");
    console.log(`blob documents: ${keys.length}`);
    const tally = { copied: 0, same: 0, conflict: 0, unreadable: 0 };
    for (const key of keys) {
      let doc: unknown;
      try {
        doc = await from.getJSON(key);
      } catch (err) {
        tally.unreadable++;
        console.log(`unreadable ${key}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      if (doc === null) {
        tally.unreadable++;
        console.log(`unreadable ${key}: not found on read`);
        continue;
      }
      const have = await to.getJSON(key);
      if (have !== null && JSON.stringify(have) === JSON.stringify(doc)) {
        tally.same++;
        continue;
      }
      if (have !== null && !overwrite) {
        tally.conflict++;
        console.log(`conflict ${key}: Postgres already holds a different document (rerun with --overwrite to take Blob's)`);
        continue;
      }
      if (!dry) await to.putJSON(key, doc);
      tally.copied++;
    }
    const rows = await sql<{ n: string }[]>`SELECT count(*)::text AS n FROM brace_store`;
    console.log(`${dry ? "would copy" : "copied"} ${tally.copied}, already same ${tally.same}, conflicts ${tally.conflict}, unreadable ${tally.unreadable}; Postgres now holds ${rows[0]?.n} documents`);
    if (tally.unreadable || tally.conflict) process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
