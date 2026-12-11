import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Run the tests inside the real Workers runtime (workerd), configured from wrangler.jsonc.
// The test-only secrets keep Better Auth deterministic and out of .dev.vars.
// Hyperdrive gets a dummy local connection string; tests mock the DB and never connect.
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          BETTER_AUTH_URL: "http://localhost:8787",
          BETTER_AUTH_SECRET: "test-only-secret-that-is-at-least-32-characters",
          GITHUB_CLIENT_ID: "test-client-id",
          GITHUB_CLIENT_SECRET: "test-client-secret",
        },
        hyperdrives: {
          HYPERDRIVE: "postgres://test:test@127.0.0.1:5432/test",
        },
      },
    }),
  ],
  test: { testTimeout: 20_000 },
});
