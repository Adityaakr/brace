/**
 * `pnpm brand`: writes every static brand file from app/_lib/brand.ts, so the
 * favicon, the app icons and the header mark can never drift apart.
 *
 *   app/icon.svg               browser tab, any size (rounded tile)
 *   app/favicon.ico            16, 32 and 48 px PNGs in one .ico, for old agents
 *   app/apple-icon.png         180 px, full bleed (iOS rounds it)
 *   public/brand/icon-{192,512}.png       manifest icons (rounded tile)
 *   public/brand/icon-maskable-512.png    manifest "maskable" (mark inside the 80% safe circle)
 *   public/brand/badge-96.png             Android notification badge (white alpha mask)
 *   public/brand/mark{,-light,-mono-white,-mono-black}.svg   the bare mark for docs and press
 *   public/brand/logo-{dark,light}.png    mark + "Brace Markets" lockup, 2x (README, sign-in sheet)
 *
 * Rasterising uses sharp (librsvg), which Next already installs for image
 * optimisation; the lockups use next/og so the name is set in the same
 * Inter Tight file the social cards use. Run after changing brand.ts and
 * commit the output; `brand.test.ts` checks the files still match.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ImageResponse } from "next/og";
import { BRAND_NAME, MARK, MARK_TONE, TILE, markDataUri, markSvg } from "../app/_lib/brand";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const req = createRequire(import.meta.url);
/** The slice of sharp's API used here. sharp is Next's dependency, not ours, so it is loaded from Next's own resolution. */
interface Pipeline {
  resize(w: number, h: number): Pipeline;
  trim(o: { threshold: number }): Pipeline;
  png(o: { compressionLevel: number }): Pipeline;
  toBuffer(): Promise<Buffer>;
}
const sharp = createRequire(req.resolve("next/package.json"))("sharp") as (input: Buffer, o?: { density: number }) => Pipeline;

const out = (p: string) => join(ROOT, p);
async function put(p: string, data: string | Buffer) {
  await mkdir(dirname(out(p)), { recursive: true });
  await writeFile(out(p), data);
  console.log(`${p.padEnd(40)} ${typeof data === "string" ? Buffer.byteLength(data) : data.length} B`);
}

/** The mark scaled about the centre of a full-bleed square, for icons whose mask is applied by the OS. */
function bleedSvg(scale: number): string {
  const stops = MARK_TONE.dark.stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("");
  const t = 16 - 16 * scale;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">${stops}</linearGradient></defs>` +
    `<rect width="32" height="32" fill="${TILE.fill}"/>` +
    `<g transform="translate(${t} ${t}) scale(${scale})"><path d="${MARK.brackets}" fill="#fff"/><path d="${MARK.diamond}" fill="url(#g)"/></g></svg>`
  );
}

const png = (svg: string, px: number) => sharp(Buffer.from(svg), { density: 72 * Math.max(1, px / 32) }).resize(px, px).png({ compressionLevel: 9 }).toBuffer();

/** A .ico holding PNG images (every browser since IE11 reads PNG entries). */
function ico(images: { px: number; data: Buffer }[]): Buffer {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ px, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(px >= 256 ? 0 : px, e);
    head.writeUInt8(px >= 256 ? 0 : px, e + 1);
    head.writeUInt8(0, e + 2);
    head.writeUInt8(0, e + 3);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.data)]);
}

async function lockup(tone: "dark" | "light"): Promise<Buffer> {
  const font = (w: number) => readFile(out(`app/_og/fonts/inter-tight-latin-${w}-normal.woff`));
  const [first, ...rest] = BRAND_NAME.split(" ");
  const mark = 64;
  const ink = tone === "dark" ? "#ffffff" : "#0e0e0e";
  const quiet = tone === "dark" ? "rgba(255,255,255,0.6)" : "rgba(14,14,14,0.6)";
  const res = new ImageResponse(
    (
      <div style={{ display: "flex", alignItems: "center", width: "100%", height: "100%", gap: 26 }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- Satori draws <img>, not next/image */}
        <img src={markDataUri({ tone })} width={mark} height={mark} alt="" />
        <div style={{ display: "flex", fontFamily: "Inter Tight", fontSize: 50, fontWeight: 600, letterSpacing: -1.25, color: ink }}>
          {first}
          <span style={{ color: quiet, fontWeight: 500, marginLeft: 13 }}>{rest.join(" ")}</span>
        </div>
      </div>
    ),
    {
      width: 640,
      height: 80,
      fonts: [
        { name: "Inter Tight", data: await font(600), weight: 600, style: "normal" },
        { name: "Inter Tight", data: await font(500), weight: 500, style: "normal" },
      ],
    },
  );
  // Satori needs a fixed canvas: render wide, then crop to the ink.
  return sharp(Buffer.from(await res.arrayBuffer())).trim({ threshold: 0 }).png({ compressionLevel: 9 }).toBuffer();
}

async function main() {
  const tile = markSvg({ tile: "round" });
  await put("app/icon.svg", `${tile}\n`);
  await put("app/favicon.ico", ico(await Promise.all([16, 32, 48].map(async (px) => ({ px, data: await png(tile, px) })))));
  await put("app/apple-icon.png", await png(bleedSvg(0.62), 180));
  await put("public/brand/icon-192.png", await png(tile, 192));
  await put("public/brand/icon-512.png", await png(tile, 512));
  await put("public/brand/icon-maskable-512.png", await png(bleedSvg(0.55), 512));
  await put("public/brand/badge-96.png", await png(markSvg({ mono: "#ffffff", icon: true }), 96));
  await put("public/brand/mark.svg", `${markSvg({ tone: "dark" })}\n`);
  await put("public/brand/mark-light.svg", `${markSvg({ tone: "light" })}\n`);
  await put("public/brand/mark-mono-white.svg", `${markSvg({ mono: "#ffffff" })}\n`);
  await put("public/brand/mark-mono-black.svg", `${markSvg({ mono: "#0e0e0e" })}\n`);
  await put("public/brand/logo-dark.png", await lockup("dark"));
  await put("public/brand/logo-light.png", await lockup("light"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
