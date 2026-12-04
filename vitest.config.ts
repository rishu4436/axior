import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.ts", "tests/unit/**/*.test.ts", "tests/security/**/*.test.ts", "tests/integration/**/*.test.ts", "apps/web/src/**/*.test.ts"],
    environment: "node",
    reporters: ["default"],
  },
});
