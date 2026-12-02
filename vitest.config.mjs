import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.js"],
    globalSetup: ["tests/setup/db-global.js"],
    setupFiles: ["tests/setup/env.js"],
    // DB tests share one test database.
    fileParallelism: false,
  },
});
