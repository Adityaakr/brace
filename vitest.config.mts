import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const bench = process.env.BENCH === "1";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./", import.meta.url)) },
  },
  test: {
    include: bench ? ["lib/**/*.bench.ts", "app/**/*.bench.ts"] : ["lib/**/*.test.ts", "app/**/*.test.ts"],
    environment: "node",
    testTimeout: bench ? 120_000 : 20_000,
  },
});
