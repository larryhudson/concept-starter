import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// The dev server runs inside src/server/main.ts, which serves the API on the same port.
export default defineConfig({
  plugins: [react()],
  test: { include: ["src/**/*.test.ts"], testTimeout: 60_000, hookTimeout: 60_000 },
});
