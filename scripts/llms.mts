/**
 * pnpm llms: rebuild llms-full.txt from the README and docs, then copy every
 * agent-facing file into public/ so the site serves it (/llms.txt,
 * /llms-full.txt, /openapi.json, /.well-known/brace.json). The docs themselves
 * (/README.md, /docs/*.md) are written at build time by scripts/site-docs.mts.
 * lib/agent/surface.test.ts fails when a copy is out of date.
 */
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildLlmsFull, SERVED } from "@/lib/agent/surface";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

writeFileSync(join(root, "llms-full.txt"), buildLlmsFull(root));
for (const [from, to] of SERVED) {
  const dest = join(root, "public", to);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(join(root, from), dest);
  console.log(`public/${to} <- ${from}`);
}
