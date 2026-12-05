import type { MetadataRoute } from "next";
import { BRAND_NAME, BRAND_SHORT, TILE } from "./_lib/brand";
import { SITE_DESCRIPTION } from "./_lib/headline";

/**
 * The web app manifest (/manifest.webmanifest). Installed, Brace Markets opens
 * on the app home, not the landing. The icons come from `pnpm brand`.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND_NAME,
    // Home screens cut labels near twelve characters; the short form fits whole.
    short_name: BRAND_SHORT,
    description: SITE_DESCRIPTION,
    id: "/app",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    background_color: TILE.fill,
    theme_color: TILE.fill,
    categories: ["finance"],
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
