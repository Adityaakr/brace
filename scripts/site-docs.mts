/**
 * Runs before `next build`: writes the README, AGENTS.md, every doc in docs/
 * and the README's diagrams and screenshots into public/ at their repo paths,
 * links made absolute, so the site serves them (/README.md, /docs/MODEL.md).
 * The copies are gitignored: each deploy serves its own commit's docs.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeSiteDocs } from "@/lib/agent/surface";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = writeSiteDocs(root, join(root, "public"));
console.log(`site docs: ${files.length} files into public/ (README.md, AGENTS.md, docs/)`);
