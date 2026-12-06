import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  workers: 1, // the tests share one server and database
  use: { baseURL: "http://localhost:5199", viewport: { width: 1280, height: 860 } },
  webServer: {
    // Its own server with a throwaway database, so tests can run while `npm run dev` is up.
    command: "tsx src/server/main.ts",
    env: { PORT: "5199", PGLITE_DIR: "memory", MAIL: "fake", WORKER: "off" },
    url: "http://localhost:5199/api/workspace",
    reuseExistingServer: false,
  },
});
