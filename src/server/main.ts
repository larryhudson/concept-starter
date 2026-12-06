/**
 * Starts the app: migrates the database, runs the outbox worker, and serves the API and the UI.
 * - DATABASE_URL: Postgres to use. Without it, embedded Postgres keeps data in PGLITE_DIR
 *   (default .data/dev; "memory" for a throwaway database, as the UI tests use).
 * - NODE_ENV=production: serve the built UI from dist/ instead of running Vite.
 * - WORKER=off: don't run the worker in this process, such as when it runs as its own service.
 */
import { createServer } from "node:http";
import { serveStatic } from "@hono/node-server/serve-static";
import { getRequestListener } from "@hono/node-server";
import { app } from "../app";
import { migrate, startWorker, type Db } from "../kernel";
import { consoleMailer, fakeMailer } from "../ports";
import { api } from "./api";

const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT ?? 3000);

async function database(): Promise<Db> {
  if (process.env.DATABASE_URL) return (await import("../kernel/db-pg")).pgDb(process.env.DATABASE_URL);
  const dir = process.env.PGLITE_DIR ?? ".data/dev";
  return (await import("../kernel/db-pglite")).pgliteDb(dir === "memory" ? undefined : dir);
}

const db = await database();
await migrate(app, db);
// Plug in real services here. In dev, emails go to the console; with MAIL=fake they're only kept in memory.
const ports = { mailer: process.env.MAIL === "fake" ? fakeMailer() : consoleMailer };
const stopWorker = process.env.WORKER === "off" ? () => {} : startWorker(app, db, { ports });

const http = api(db, { ports, dev });
if (!dev) http.use("/*", serveStatic({ root: "./dist" })).get("*", serveStatic({ path: "./dist/index.html" }));
const handle = getRequestListener(http.fetch);

let vite: import("vite").ViteDevServer | undefined;
if (dev) {
  const { createServer: createVite } = await import("vite");
  vite = await createVite({ server: { middlewareMode: true, hmr: { port: port + 20000 } }, appType: "spa" });
}

const server = createServer((req, res) => {
  if (vite && !req.url?.startsWith("/api/")) return vite.middlewares(req, res);
  handle(req, res);
});
server.listen(port, "0.0.0.0", () => console.log(`${app.name} on http://localhost:${port}${dev ? " (dev)" : ""}`));

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    stopWorker();
    server.close();
    await vite?.close();
    await db.close();
    process.exit(0);
  });
}
