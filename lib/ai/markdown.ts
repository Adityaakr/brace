/**
 * The little markdown Brace AI writes (paragraphs, lists, pipe tables,
 * bold, italic, code, links) parsed into a tree the panel renders as React
 * elements: no HTML strings, no dangerouslySetInnerHTML. Links survive only
 * when they point at a Brace page or at a source Brace reads from, so text
 * planted in a data source cannot turn into a link anywhere else.
 */

export type Inline =
  | { k: "text"; v: string }
  | { k: "b"; c: Inline[] }
  | { k: "i"; c: Inline[] }
  | { k: "code"; v: string }
  | { k: "link"; href: string; external: boolean; c: Inline[] };

export type Block =
  | { k: "p"; c: Inline[] }
  | { k: "ul" | "ol"; items: Inline[][] }
  | { k: "table"; head: Inline[][]; rows: Inline[][][] };

/** Hosts Brace cites: its venues, crowd sources and official calendars. */
const HOSTS = [
  "bracemarkets.com",
  "brace-beta.vercel.app",
  "phoenix.trade",
  "world.xyz",
  "jup.ag",
  "polymarket.com",
  "hyperliquid.xyz",
  "federalreserve.gov",
  "bls.gov",
  "bea.gov",
  "treasurydirect.gov",
  "home.treasury.gov",
  "eia.gov",
  "defillama.com",
  "ecb.europa.eu",
  "bankofengland.co.uk",
  "boj.or.jp",
  "bankofcanada.ca",
  "snb.ch",
  "sec.gov",
  "census.gov",
  "dol.gov",
  "solscan.io",
];

/** Brace's own hosts: the domain, its www alias and the Vercel URL that still serves the same deploy. */
const OWN = ["bracemarkets.com", "www.bracemarkets.com", "brace-beta.vercel.app"];

const INTERNAL = /^\/(?!\/)[A-Za-z0-9/_\-.%?=&#]*$/;
const SITE = "https://bracemarkets.com";

/**
 * An internal path as the browser will resolve it, or null. Dot segments and encoded dots are
 * resolved first, so `/..//evil.example` (which resolves to `//evil.example`) cannot leave the site.
 */
function internal(path: string): string | null {
  if (!INTERNAL.test(path)) return null;
  let u: URL;
  try {
    u = new URL(path, SITE);
  } catch {
    return null;
  }
  const resolved = `${u.pathname}${u.search}${u.hash}`;
  return u.origin === SITE && INTERNAL.test(resolved) ? resolved : null;
}

/** A safe href, or null. Internal paths stay internal; external links must be https to a cited host. */
export function safeHref(raw: string): { href: string; external: boolean } | null {
  const h = raw.trim();
  if (h.startsWith("/")) {
    const path = internal(h);
    return path ? { href: path, external: false } : null;
  }
  let u: URL;
  try {
    u = new URL(h);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (!HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) return null;
  if (OWN.includes(host)) {
    const path = internal(`${u.pathname}${u.search}${u.hash}`);
    return path ? { href: path, external: false } : null;
  }
  return { href: u.toString(), external: true };
}

const INLINE = /(\*\*([^*]+)\*\*|__([^_]+)__|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_)/;

export function parseInline(s: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let rest = s;
  while (rest) {
    const m = depth < 3 ? INLINE.exec(rest) : null;
    if (!m) {
      out.push({ k: "text", v: rest });
      break;
    }
    if (m.index > 0) out.push({ k: "text", v: rest.slice(0, m.index) });
    const [all, , b1, b2, code, label, href, i1, i2] = m;
    if (b1 ?? b2) out.push({ k: "b", c: parseInline((b1 ?? b2)!, depth + 1) });
    else if (code !== undefined) out.push({ k: "code", v: code });
    else if (label !== undefined) {
      const safe = safeHref(href!);
      if (safe) out.push({ k: "link", href: safe.href, external: safe.external, c: parseInline(label, depth + 1) });
      else out.push(...parseInline(label, depth + 1));
    } else out.push({ k: "i", c: parseInline((i1 ?? i2)!, depth + 1) });
    rest = rest.slice(m.index + all!.length);
  }
  return out;
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => parseInline(c.trim()));

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ k: "p", c: parseInline(para.join(" ")) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const t = line.trim();
    if (!t) {
      flush();
      continue;
    }
    // Pipe table: a header row, then a --- separator row.
    if (t.startsWith("|") && /^\|?\s*:?-{2,}/.test(lines[i + 1]?.trim() ?? "")) {
      flush();
      const head = cells(t);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.trim().startsWith("|")) rows.push(cells(lines[i++]!));
      i--;
      blocks.push({ k: "table", head, rows });
      continue;
    }
    const ul = /^[-*•]\s+(.*)$/.exec(t);
    const ol = /^\d+[.)]\s+(.*)$/.exec(t);
    if (ul || ol) {
      flush();
      const kind = ul ? "ul" : "ol";
      const items: Inline[][] = [];
      let j = i;
      while (j < lines.length) {
        const lt = lines[j]!.trim();
        const m = kind === "ul" ? /^[-*•]\s+(.*)$/.exec(lt) : /^\d+[.)]\s+(.*)$/.exec(lt);
        if (!m) break;
        items.push(parseInline(m[1]!));
        j++;
      }
      blocks.push({ k: kind, items });
      i = j - 1;
      continue;
    }
    // Headings render as bold paragraphs (the panel has no heading scale); so does a line that is
    // all bold, which the model writes as a mini-heading over the next line.
    const h = /^#{1,6}\s+(.*)$/.exec(t) ?? /^\*\*([^*]+)\*\*:?$/.exec(t);
    if (h) {
      flush();
      blocks.push({ k: "p", c: [{ k: "b", c: parseInline(h[1]!) }] });
      continue;
    }
    para.push(t);
  }
  flush();
  return blocks;
}
