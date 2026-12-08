import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

/**
 * The agent surface: the files that let an AI agent read Brace without
 * running it. The repo holds the sources; `pnpm llms` writes the generated
 * `llms-full.txt` and copies each served file into `public/`, and
 * `surface.test.ts` fails when any copy drifts.
 */

export const REPO = "https://github.com/builderbroxd/brace-market";
export const SITE = "https://brace-market.vercel.app";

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
  "docs/MODEL.md",
  "docs/BACKTEST.md",
  "docs/API.md",
  "docs/PHOENIX.md",
  "docs/WORLD.md",
  "docs/DATA.md",
  "docs/TRADE.md",
  "docs/TIMEOUT.md",
  "docs/RECEIPTS.md",
  "docs/BLINKS.md",
  "docs/AI.md",
  "docs/PROOF-REFERENCES.md",
] as const;

const ABSOLUTE = /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i;

/** A link inside `file` made absolute, so it still works out of the repo. */
export function absolutize(target: string, file: string): string {
  if (!target || ABSOLUTE.test(target)) return target;
  const hash = target.indexOf("#");
  const path = hash === -1 ? target : target.slice(0, hash);
  const anchor = hash === -1 ? "" : target.slice(hash);
  if (!path) return target;
  const resolved = normalize(path.startsWith("/") ? path.slice(1) : join(dirname(file), path)).replaceAll("\\", "/");
  if (resolved.startsWith("..")) return target;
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
    return `<!-- source: ${REPO}/blob/main/${file} -->\n\n${body}`;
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
