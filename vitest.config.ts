import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      miniflare: {
        compatibilityDate: "2026-12-01",
        d1Databases: ["DB"],
        bindings: { SALT: "test-salt", MIGRATIONS: await readD1Migrations("migrations") },
      },
    })),
  ],
  test: { include: ["test/**/*.test.ts"] },
});
