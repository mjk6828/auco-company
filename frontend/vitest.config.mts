import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests for pure logic (features/*/model, shared). Components and pages are checked by tsc, lint and build.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // Not UTC on purpose: CI runners are UTC, which would hide time-zone bugs (e.g. clockTime's "Z" handling).
  test: { include: ["src/**/*.test.ts"], environment: "node", env: { TZ: "Asia/Seoul" } },
});
