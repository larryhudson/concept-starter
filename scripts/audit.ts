/**
 * Checks a live database: every concept and app promise, and outbox jobs that need a person.
 * Run it on a schedule in production (`DATABASE_URL=… npm run audit`); it exits non-zero if anything's wrong.
 */
import { app } from "../src/app";
import { audit, sql } from "../src/kernel";
import { pgDb } from "../src/kernel/db-pg";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL");
const db = pgDb(url);
const broken = await audit(app, db);
const dead = await db.all(sql`select id, flow, sync, attempts, last_error from kernel.outbox where status = 'dead' order by seq`);
for (const b of broken) console.error(`Broken promise: ${b.promise}\n  ${JSON.stringify(b.rows.slice(0, 5))}`);
for (const d of dead) console.error(`Dead job ${d.id} (${d.sync}, flow ${d.flow}): ${d.last_error}`);
await db.close();
if (broken.length || dead.length) process.exit(1);
console.log("All promises hold, and no jobs need attention.");
