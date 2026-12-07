import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 600_000,
    // the integration test owns an anvil process: keep files isolated and sequential
    fileParallelism: false,
  },
});
