import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import { OWNER_TEST_SETTINGS } from "./tests/helpers/ownerSettings";

export default defineConfig({
  resolve: {
    alias: {
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
      "@worker": fileURLToPath(new URL("./src/worker", import.meta.url)),
      // workerd's built-in module, for suites that import the Worker entry module under Node.
      "cloudflare:workers": fileURLToPath(new URL("./tests/stubs/cloudflare-workers.ts", import.meta.url)),
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    // The ported Boss OS suites need the workers pool, which cannot coexist with this file's
    // per-file miniflare setup. They run under vitest.boss.config.ts instead.
    exclude: ["tests/boss/**"],
    environment: "node",
    env: OWNER_TEST_SETTINGS,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    /**
     * Every suite stands up its own miniflare instance, and each one binds a local port. Past
     * ~8 suites in flight the machine runs out of ephemeral ports and workers fail with
     * EADDRNOTAVAIL — a resource limit, not a test failure. The continuation took the suite from
     * 17 files to 26, so concurrency is capped here rather than left to the default (CPU count).
     */
    maxWorkers: 4,
    // The sign-in library imports cloudflare:workers; inlined, so the alias above reaches it under Node.
    server: { deps: { inline: ["@cloudflare/workers-oauth-provider"] } },
  },
});
