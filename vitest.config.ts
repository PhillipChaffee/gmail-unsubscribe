// The coverage gate: `npm test` fails under 95% on any of the four axes.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    environment: "node", // Component tests opt into jsdom with a @vitest-environment comment
    coverage: {
      enabled: true, // `npm test` never runs without the gate
      provider: "v8",
      include: ["{server,shared,web}/**/*.{ts,tsx}"], // Names every shipped source, so a never-imported file counts as uncovered
      thresholds: { lines: 95, functions: 95, branches: 95, statements: 95 },
      reporter: ["text", "lcov"],
      reportOnFailure: true, // A red build still reports its real number
    },
  },
});
