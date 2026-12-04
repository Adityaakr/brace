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
      { source: "/today", destination: "/app", permanent: true },
      { source: "/risk", destination: "/portfolio?tab=risk", permanent: true },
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
