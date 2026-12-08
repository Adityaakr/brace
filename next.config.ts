import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // "use cache" entries are served stale until they expire while Next refreshes
  // them in the background, instead of making the first visitor after each
  // revalidate window wait on Phoenix and the crowd sources (lib/cache/swr-handler.cjs).
  // "use cache: remote" (the upstream reads every instance shares) is Vercel's
  // runtime cache on Vercel; elsewhere it gets the same stale-while-revalidate store.
  cacheHandlers: {
    default: require.resolve("./lib/cache/swr-handler.cjs"),
    ...(process.env.VERCEL ? {} : { remote: require.resolve("./lib/cache/swr-handler.cjs") }),
  },
  partialPrefetching: true,
  // Keep the repo free of the auto-generated AGENTS.md block.
  agentRules: false,
  // graph: each route loads close to only the CSS it uses (the landing's 7 KB
  // stays off the app routes). See docs/PERF.md, "Landing".
  experimental: { agentUpgrade: false, cssChunking: "graph" },
  poweredByHeader: false,
  // Open Graph cards read their fonts from disk (app/_og/frame.tsx).
  outputFileTracingIncludes: {
    "/**/opengraph-image": ["./app/_og/fonts/*.woff"],
    "/opengraph-image": ["./app/_og/fonts/*.woff"],
    // The Blink's icon is a route handler, not an opengraph-image file.
    "/api/actions/odds/image": ["./app/_og/fonts/*.woff"],
  },
  reactStrictMode: true,
  // Old sections fold into the new ones; links people shared keep working.
  async redirects() {
    return [
      { source: "/today", destination: "/app", permanent: true },
      { source: "/risk", destination: "/portfolio?tab=risk", permanent: true },
      // The Kalshi board is gone (Kalshi's terms bar public display without consent).
      { source: "/markets/predictions", destination: "/predictions", permanent: true },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
