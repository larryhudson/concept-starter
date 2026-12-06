/**
 * A migrated database for tests: embedded Postgres by default, or a fresh database on a real server
 * when TEST_DATABASE_URL is set (`TEST_DATABASE_URL=postgres://… npm run check`).
 */
import type { App } from "./app";
import type { Db } from "./db";
import { pgDb } from "./db-pg";
import { pgliteDb } from "./db-pglite";
import { migrate } from "./migrate";

export async function testDb(app: App): Promise<Db> {
  const server = process.env.TEST_DATABASE_URL;
  let db: Db;
  if (server) {
    const name = `test_${crypto.randomUUID().replaceAll("-", "")}`;
    const admin = pgDb(server);
    await admin.exec(`create database ${name}`);
    await admin.close();
    const url = new URL(server);
    url.pathname = `/${name}`;
    db = pgDb(url.toString());
  } else {
    db = await pgliteDb();
  }
  await migrate(app, db);
  return db;
}
