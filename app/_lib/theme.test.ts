import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { THEME_KEY, THEME_SCRIPT } from "./theme";

/*
 * WCAG 2.x contrast for both themes, computed from the tokens themselves
 * (app/globals.css), so a palette change that breaks AA fails here before it
 * ships. Translucent colours are flattened onto the surface they sit on.
 */

const CSS = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");

function block(selector: string): Record<string, string> {
  const at = CSS.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`no ${selector} block`);
  let depth = 0;
  let end = at;
  for (let i = CSS.indexOf("{", at); i < CSS.length; i++) {
    if (CSS[i] === "{") depth++;
    else if (CSS[i] === "}" && --depth === 0) {
      end = i;
      break;
    }
  }
  const body = CSS.slice(CSS.indexOf("{", at) + 1, end).replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim();
  return out;
}

const DARK = block(":root");
const LIGHT = { ...DARK, ...block(':root[data-theme="light"]') };
const THEMES = { dark: DARK, light: LIGHT } as const;

function resolve(tokens: Record<string, string>, value: string, depth = 0): string {
  if (depth > 12) throw new Error(`var() loop in ${value}`);
  return value.replace(/var\((--[\w-]+)(?:,\s*([^)]+))?\)/g, (_, name: string, fallback?: string) => {
    const v = tokens[name] ?? fallback;
    if (v === undefined) throw new Error(`unknown token ${name}`);
    return resolve(tokens, v, depth + 1);
  });
}

type RGBA = [number, number, number, number];

function parse(c: string): RGBA {
  const hex = /^#([0-9a-f]{6})$/i.exec(c);
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgb = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*(?:\/\s*([0-9.]+))?\s*\)$/.exec(c);
  if (rgb) return [+rgb[1]!, +rgb[2]!, +rgb[3]!, rgb[4] === undefined ? 1 : +rgb[4]];
  throw new Error(`cannot parse colour ${c}`);
}

function color(theme: Record<string, string>, token: string): RGBA {
  return parse(resolve(theme, theme[token] ?? token));
}

function over(fg: RGBA, bg: RGBA): RGBA {
  const a = fg[3];
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
}

function luminance([r, g, b]: RGBA): number {
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function contrast(theme: Record<string, string>, fg: string, bg: string): number {
  const back = color(theme, bg);
  const a = luminance(over(color(theme, fg), back));
  const b = luminance(back);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const SURFACES = ["--bg", "--surface", "--surface-2"];
/** Text colours: 4.5:1 (AA, body text) on every surface they appear on. */
const TEXT = [
  "--text",
  "--text-2",
  "--text-3",
  "--accent-hi",
  "--lilac",
  "--up",
  "--down",
  "--calm",
  "--watch",
  "--danger",
  "--critical",
  "--cat-rates",
  "--cat-inflation",
  "--cat-jobs-growth",
  "--cat-supply",
  "--cat-earnings",
  "--cat-crypto",
  "--cat-hours",
  "--cat-commodities",
  "--cat-politics",
  "--cat-sports",
];

describe.each(Object.entries(THEMES))("the %s theme", (_name, theme) => {
  it.each(TEXT.flatMap((fg) => SURFACES.map((bg) => [fg, bg] as const)))("%s on %s meets AA (4.5:1)", (fg, bg) => {
    expect(contrast(theme, fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps secondary and faint text at AA on the darkest card ground", () => {
    expect(contrast(theme, "--text-2", "--surface-3")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(theme, "--text-3", "--surface-3")).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ["--calm", "--calm-bg"],
    ["--watch", "--watch-bg"],
    ["--danger", "--danger-bg"],
    ["--critical", "--critical-bg"],
  ])("%s text on its own tinted cell (%s on --surface) meets AA", (fg, tint) => {
    const cell = over(color(theme, tint), color(theme, "--surface"));
    const a = luminance(over(color(theme, fg), cell));
    const b = luminance(cell);
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  it("draws the focus ring at 3:1 or more against every surface (non-text)", () => {
    for (const bg of SURFACES) expect(contrast(theme, "--focus", bg)).toBeGreaterThanOrEqual(3);
  });

  it("labels filled controls at AA: buy, sell and the accent fill", () => {
    expect(contrast(theme, "--on-up", "--up")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(theme, "--on-down", "--down")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(theme, "--on-accent", "--accent-hi")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(theme, "--selection-ink", "--selection-bg")).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the primary button's dark label at AA across the whole gradient", () => {
    const stops = resolve(theme, theme["--grad-brand"]!).match(/#[0-9a-f]{6}/gi)!;
    expect(stops.length).toBeGreaterThanOrEqual(3);
    for (const s of stops) expect(contrast(theme, "--on-brand", s)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("Solana tone", () => {
  const hue = ([r, g, b]: RGBA) => {
    const [R, G, B] = [r / 255, g / 255, b / 255];
    const max = Math.max(R, G, B);
    const d = max - Math.min(R, G, B);
    if (!d) return 0;
    const h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
    return (h * 60 + 360) % 360;
  };

  it("uses Solana's purple and green as the brand colours", () => {
    expect(DARK["--sol-purple"]).toBe("#9945ff");
    expect(DARK["--sol-green"]).toBe("#14f195");
    for (const theme of [DARK, LIGHT]) expect(resolve(theme, theme["--accent"]!)).toBe("#9945ff");
  });

  it("keeps up and calm a different green from the brand's mint, in both themes", () => {
    const mint = hue(parse(DARK["--sol-green"]!));
    for (const theme of [DARK, LIGHT]) {
      const up = color(theme, "--up");
      expect(Math.abs(hue(up) - mint)).toBeGreaterThanOrEqual(10);
      // and never the brand green itself
      expect(resolve(theme, theme["--up"]!)).not.toBe(DARK["--sol-green"]);
    }
  });

  it("keeps up and down distinct from each other", () => {
    for (const theme of [DARK, LIGHT]) expect(Math.abs(hue(color(theme, "--up")) - hue(color(theme, "--down")))).toBeGreaterThan(90);
  });
});

describe("THEME_SCRIPT", () => {
  type Env = { stored: string | null; prefersLight: boolean };
  function run({ stored, prefersLight }: Env) {
    const dataset: Record<string, string> = {};
    const listeners: (() => void)[] = [];
    const mql = { matches: prefersLight, addEventListener: (_: string, fn: () => void) => listeners.push(fn) };
    const env = {
      document: { documentElement: { dataset } },
      window: { matchMedia: () => mql },
      matchMedia: () => mql,
      localStorage: { getItem: (k: string) => (k === THEME_KEY ? stored : null) },
    };
    new Function(...Object.keys(env), THEME_SCRIPT)(...Object.values(env));
    return { dataset, mql, listeners };
  }

  it("follows the system preference when nothing is stored", () => {
    expect(run({ stored: null, prefersLight: true }).dataset.theme).toBe("light");
    expect(run({ stored: null, prefersLight: false }).dataset.theme).toBe("dark");
  });

  it("applies a stored choice over the system preference", () => {
    expect(run({ stored: "dark", prefersLight: true }).dataset.theme).toBe("dark");
    expect(run({ stored: "light", prefersLight: false }).dataset.theme).toBe("light");
  });

  it("ignores a stored value that is not a theme", () => {
    expect(run({ stored: "purple", prefersLight: true }).dataset.theme).toBe("light");
  });

  it("keeps following the system while no choice is stored", () => {
    const r = run({ stored: null, prefersLight: false });
    r.mql.matches = true;
    for (const fn of r.listeners) fn();
    expect(r.dataset.theme).toBe("light");
  });

  it("survives blocked storage", () => {
    const dataset: Record<string, string> = {};
    const mql = { matches: true, addEventListener() {} };
    const env = {
      document: { documentElement: { dataset } },
      window: { matchMedia: () => mql },
      matchMedia: () => mql,
      localStorage: {
        getItem() {
          throw new Error("SecurityError");
        },
      },
    };
    new Function(...Object.keys(env), THEME_SCRIPT)(...Object.values(env));
    expect(dataset.theme).toBe("light");
  });

  it("stays small: it is inlined into every page", () => {
    expect(THEME_SCRIPT.length).toBeLessThan(400);
  });
});
