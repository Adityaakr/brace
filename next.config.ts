import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Keep the repo free of the auto-generated AGENTS.md block.
  agentRules: false,
  experimental: { agentUpgrade: false },
  poweredByHeader: false,
  // Open Graph cards read their fonts from disk (app/_og/frame.tsx).
  outputFileTracingIncludes: {
    "/**/opengraph-image": ["./app/_og/fonts/*.woff"],
    "/opengraph-image": ["./app/_og/fonts/*.woff"],
  },
  reactStrictMode: true,
  // Old sections fold into the new ones; links people shared keep working.
  async redirects() {
    return [
      { source: "/today", destination: "/", permanent: true },
    ];
  },
  // Until the trade terminal's own /trade/[market] page exists, a /trade link
  // shows the market page. Fallback rewrites run only when no page matches, so
  // the terminal's route takes over by itself when it ships.
  async rewrites() {
    return { beforeFiles: [], afterFiles: [], fallback: [{ source: "/trade/:symbol", destination: "/markets/:symbol" }] };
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
