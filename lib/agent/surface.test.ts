import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { absolutize, absolutizeLinks, buildLlmsFull, isSiteDoc, REPO, SERVED, SITE, siteDocs, siteUrl, writeSiteDocs } from "./surface";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (p: string) => readFileSync(join(root, p), "utf8");

type Evidence = { label: string; url?: string; path?: string };
type Claim = { id: string; claim: string; status: string; evidence: Evidence[]; check: string };
type Manifest = { statusKey: Record<string, string>; claims: Claim[]; links: Record<string, string> };

describe("agent surface", () => {
  it("llms-full.txt is built from the current README and docs (run pnpm llms)", () => {
    expect(read("llms-full.txt") === buildLlmsFull(root)).toBe(true);
  });

  it.each(SERVED)("public/%s is the same as its source (run pnpm llms)", (from, to) => {
    expect(read(join("public", to)) === read(from)).toBe(true);
  });

  it("llms.txt follows llmstxt.org: an H1, a summary quote, then sections of links", () => {
    const lines = read("llms.txt").split("\n");
    expect(lines[0]).toMatch(/^# \S/);
    expect(lines.find((l) => l.startsWith(">"))).toBeTruthy();
    expect(lines.filter((l) => l.startsWith("## ")).length).toBeGreaterThan(2);
  });

  it("every doc llms.txt links to on the site is one the site serves", () => {
    const urls = [...read("llms.txt").matchAll(/\]\((https:[^)\s]+)\)/g)].map((m) => m[1]);
    expect(urls.filter((u) => u.startsWith("https://raw.githubusercontent.com/"))).toEqual([]);
    const docs = urls.filter((u) => u.startsWith(`${SITE}/`) && /\.md(?:#|$)/.test(u)).map((u) => u.slice(SITE.length + 1).split("#")[0]);
    expect(docs.length).toBeGreaterThan(10);
    for (const p of docs) {
      expect(isSiteDoc(p), p).toBe(true);
      expect(existsSync(join(root, p)), p).toBe(true);
    }
  });

  it("the site serves the README, AGENTS.md, every doc and everything the README shows", () => {
    const served = siteDocs(root);
    expect(served).toEqual(expect.arrayContaining(["README.md", "AGENTS.md", "docs/MODEL.md", "docs/diagrams/architecture.svg"]));
    for (const f of readdirSync(join(root, "docs")).filter((f) => f.endsWith(".md"))) expect(served, f).toContain(`docs/${f}`);
    const readme = read("README.md");
    const images = [...readme.matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]).filter((t) => !/^https?:/.test(t));
    expect(images.length).toBeGreaterThan(5);
    for (const t of images) expect(siteUrl(t), t).not.toBeNull();
  });

  it("served Markdown keeps no relative link, so it reads off the site", () => {
    const out = mkdtempSync(join(tmpdir(), "site-docs-"));
    try {
      const files = writeSiteDocs(root, out);
      for (const f of files.filter((f) => f.endsWith(".md"))) {
        const text = readFileSync(join(out, f), "utf8");
        const rel = [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]).filter((t) => !/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(t) && !t.startsWith("../.."));
        expect(rel, f).toEqual([]);
      }
      expect(readFileSync(join(out, "README.md"), "utf8")).toContain(`(${SITE}/docs/ONCHAIN.md`);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it("the judge manifest parses, uses known statuses, and every evidence path exists", () => {
    const m = JSON.parse(read("docs/judge.json")) as Manifest;
    expect(m.claims.length).toBeGreaterThan(5);
    expect(new Set(m.claims.map((c) => c.id)).size).toBe(m.claims.length);
    for (const c of m.claims) {
      expect(Object.keys(m.statusKey), c.id).toContain(c.status);
      expect(c.evidence.length, c.id).toBeGreaterThan(0);
      expect(c.check, c.id).toBeTruthy();
      for (const e of c.evidence) {
        expect(Boolean(e.url) !== Boolean(e.path), `${c.id}: ${e.label}`).toBe(true);
        if (e.path) expect(existsSync(join(root, e.path)), `${c.id}: ${e.path}`).toBe(true);
        if (e.url) expect(e.url).toMatch(/^https:\/\//);
      }
    }
    expect(m.links.live).toBe(SITE);
    expect(m.links.repo).toBe(REPO);
  });

  it("every OpenAPI path has a route handler", () => {
    const spec = JSON.parse(read("docs/openapi.json")) as { openapi: string; servers: { url: string }[]; paths: Record<string, unknown> };
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.servers[0].url).toBe(SITE);
    for (const p of Object.keys(spec.paths)) {
      const dir = p.replace(/\{(\w+)\}/g, "[$1]");
      expect(existsSync(join(root, "app", dir, "route.ts")), p).toBe(true);
    }
  });
});

describe("absolutize", () => {
  it("resolves links relative to the file they are in, to the site when it serves the file", () => {
    expect(absolutize("MODEL.md#4-acceptance-case-brief", "docs/API.md")).toBe(`${SITE}/docs/MODEL.md#4-acceptance-case-brief`);
    expect(absolutize("../AGENTS.md", "docs/API.md")).toBe(`${SITE}/AGENTS.md`);
    expect(absolutize("docs/screens/readme-trade-1440.jpg", "README.md")).toBe(`${SITE}/docs/screens/readme-trade-1440.jpg`);
    expect(absolutize("docs/judge.json", "README.md")).toBe(`${SITE}/.well-known/brace.json`);
    expect(absolutize("public/brand/logo-dark.png", "README.md")).toBe(`${SITE}/brand/logo-dark.png`);
  });

  it("resolves the rest into the repository", () => {
    expect(absolutize("../app/_lib/ai.ts", "docs/AI.md")).toBe(`${REPO}/blob/main/app/_lib/ai.ts`);
    expect(absolutize("docs/screens/a.jpg", "README.md")).toBe(`${REPO}/raw/main/docs/screens/a.jpg`);
    expect(absolutize("docs", "README.md")).toBe(`${REPO}/blob/main/docs`);
  });

  it("leaves absolute links, anchors and paths outside the repo alone", () => {
    for (const t of ["https://x.y/z", "#section", "mailto:a@b.c", "//cdn.x/y", "../../outside.md"]) expect(absolutize(t, "docs/A.md")).toBe(t);
  });

  it("rewrites Markdown links and HTML attributes", () => {
    const out = absolutizeLinks('[a](docs/X.md) <img src="docs/y.svg"> [b](https://z.w)', "README.md");
    expect(out).toBe(`[a](${SITE}/docs/X.md) <img src="${REPO}/raw/main/docs/y.svg"> [b](https://z.w)`);
  });
});
