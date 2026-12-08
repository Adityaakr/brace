import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

/**
 * The agent surface: the files that let an AI agent read Brace without
 * running it. The repo holds the sources; `pnpm llms` writes the generated
 * `llms-full.txt` and copies each served file into `public/`, and
 * `surface.test.ts` fails when any copy drifts.
 *
 * The site also serves the docs themselves, at their repo paths (/README.md,
 * /AGENTS.md, /docs/MODEL.md, the README's diagrams and screenshots), so an
 * agent can read every one while the repository is private. `pnpm build`
 * writes them into public/ (gitignored) with `writeSiteDocs`, so they always
 * match the deployed commit and there is no copy to keep in step.
 */

export const REPO = "https://github.com/Adityaakr/brace";
export const SITE = "https://bracemarkets.com";

/** Served copies: [source in the repo, path under public/]. */
export const SERVED: ReadonlyArray<readonly [string, string]> = [
  ["llms.txt", "llms.txt"],
  ["llms-full.txt", "llms-full.txt"],
  ["docs/openapi.json", "openapi.json"],
  ["docs/judge.json", ".well-known/brace.json"],
];

/** The docs concatenated into llms-full.txt, in reading order. */
export const FULL_SOURCES = [
  "README.md",
  "docs/JUDGE-REVIEW.md",
  "docs/ONCHAIN.md",
  "docs/ONCHAIN-PROOF.md",
  "docs/MODEL.md",
  "docs/BACKTEST.md",
  "docs/API.md",
  "docs/INTEGRATIONS.md",
  "docs/PHOENIX.md",
  "docs/WORLD.md",
  "docs/DATA.md",
  "docs/TRADE.md",
  "docs/HEDGE.md",
  "docs/WALLETS.md",
  "docs/TIMEOUT.md",
  "docs/SECURITY.md",
  "docs/PORTFOLIO.md",
  "docs/RECEIPTS.md",
  "docs/BLINKS.md",
  "docs/AI.md",
  "docs/PROOF-REFERENCES.md",
] as const;

/**
 * Whether the site serves the repo file at `path` (repo-relative) at the same
 * path: the README, AGENTS.md, every Markdown doc directly in docs/, and the
 * README's diagrams and screenshots. Not docs/screens as a whole (57 MB).
 */
export function isSiteDoc(path: string): boolean {
  return (
    path === "README.md" ||
    path === "AGENTS.md" ||
    /^docs\/[\w-]+\.md$/.test(path) ||
    /^docs\/diagrams\/[\w-]+\.(?:svg|excalidraw)$/.test(path) ||
    /^docs\/screens\/readme-[\w-]+\.jpg$/.test(path)
  );
}

/** Where the site serves the repo file at `path`, or null when only the repository has it. */
export function siteUrl(path: string): string | null {
  const copy = SERVED.find(([from]) => from === path);
  if (copy) return `${SITE}/${copy[1]}`;
  if (path.startsWith("public/")) return `${SITE}/${path.slice("public/".length)}`;
  return isSiteDoc(path) ? `${SITE}/${path}` : null;
}

const ABSOLUTE = /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i;

/**
 * A link inside `file` made absolute, so it still works out of the repo: on
 * the site when the site serves that file, otherwise in the repository.
 */
export function absolutize(target: string, file: string): string {
  if (!target || ABSOLUTE.test(target)) return target;
  const hash = target.indexOf("#");
  const path = hash === -1 ? target : target.slice(0, hash);
  const anchor = hash === -1 ? "" : target.slice(hash);
  if (!path) return target;
  const resolved = normalize(path.startsWith("/") ? path.slice(1) : join(dirname(file), path)).replaceAll("\\", "/");
  if (resolved.startsWith("..")) return target;
  const site = siteUrl(resolved);
  if (site) return `${site}${anchor}`;
  const kind = /\.(?:png|jpe?g|gif|svg|webp)$/i.test(resolved) ? "raw" : "blob";
  return `${REPO}/${kind}/main/${resolved}${anchor}`;
}

/** Every relative Markdown link and HTML src/srcset/href in `text`, made absolute. */
export function absolutizeLinks(text: string, file: string): string {
  return text
    .replace(/(\]\()([^)\s]+)(\))/g, (_, a: string, t: string, b: string) => a + absolutize(t, file) + b)
    .replace(/\b(src|srcset|href)="([^"]+)"/g, (_, attr: string, t: string) => `${attr}="${absolutize(t, file)}"`);
}

/** llms-full.txt, built from the repo at `root`. Deterministic: no dates, no environment. */
export function buildLlmsFull(root: string): string {
  const head = readFileSync(join(root, "llms.txt"), "utf8").trimEnd();
  const parts = FULL_SOURCES.map((file) => {
    const body = absolutizeLinks(readFileSync(join(root, file), "utf8"), file).trim();
    return `<!-- source: ${SITE}/${file} -->\n\n${body}`;
  });
  return [
    head,
    "",
    "---",
    "",
    "The rest of this file is the README and the main docs of the repository, in full, with every link made absolute.",
    "",
    parts.join("\n\n---\n\n"),
    "",
  ].join("\n");
}

/** Every repo file the site serves at its own path (see isSiteDoc), sorted. */
export function siteDocs(root: string): string[] {
  const list = (dir: string) => readdirSync(join(root, dir)).map((f) => `${dir}/${f}`);
  return ["README.md", "AGENTS.md", ...list("docs"), ...list("docs/diagrams"), ...list("docs/screens")].filter(isSiteDoc).sort();
}

/**
 * Write every site doc into `out` (public/ in the build) at its repo path.
 * Markdown gets every relative link made absolute, since /docs/API.md on the
 * site cannot reach ../lib/odds; images are copied as they are.
 */
export function writeSiteDocs(root: string, out: string): string[] {
  const files = siteDocs(root);
  for (const file of files) {
    const dest = join(out, file);
    mkdirSync(dirname(dest), { recursive: true });
    if (file.endsWith(".md")) writeFileSync(dest, absolutizeLinks(readFileSync(join(root, file), "utf8"), file));
    else copyFileSync(join(root, file), dest);
  }
  return files;
}
