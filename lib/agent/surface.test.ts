import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { absolutize, absolutizeLinks, buildLlmsFull, REPO, SERVED, SITE } from "./surface";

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

  it("every repo file llms.txt links to exists", () => {
    const raw = "https://raw.githubusercontent.com/builderbroxd/brace-market/main/";
    const paths = [...read("llms.txt").matchAll(/\]\((https:[^)\s]+)\)/g)].map((m) => m[1]).filter((u) => u.startsWith(raw));
    expect(paths.length).toBeGreaterThan(10);
    for (const u of paths) expect(existsSync(join(root, u.slice(raw.length))), u).toBe(true);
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
  it("resolves links relative to the file they are in", () => {
    expect(absolutize("MODEL.md#4-acceptance-case-brief", "docs/API.md")).toBe(`${REPO}/blob/main/docs/MODEL.md#4-acceptance-case-brief`);
    expect(absolutize("../app/_lib/ai.ts", "docs/AI.md")).toBe(`${REPO}/blob/main/app/_lib/ai.ts`);
    expect(absolutize("docs/screens/a.jpg", "README.md")).toBe(`${REPO}/raw/main/docs/screens/a.jpg`);
  });

  it("leaves absolute links, anchors and paths outside the repo alone", () => {
    for (const t of ["https://x.y/z", "#section", "mailto:a@b.c", "//cdn.x/y", "../../outside.md"]) expect(absolutize(t, "docs/A.md")).toBe(t);
  });

  it("rewrites Markdown links and HTML attributes", () => {
    const out = absolutizeLinks('[a](docs/X.md) <img src="docs/y.svg"> [b](https://z.w)', "README.md");
    expect(out).toBe(`[a](${REPO}/blob/main/docs/X.md) <img src="${REPO}/raw/main/docs/y.svg"> [b](https://z.w)`);
  });
});
