/**
 * Records each concept's contract in contract.lock.json. Refuses when a contract changed but no new
 * changelog entry names that concept, so every user-facing change gets written down. Run `npm run lock`.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { app } from "../src/app";
import { LOCK_FILE, lockFor, unrecorded, type Lock } from "../src/kernel/contract";

const old: Lock = existsSync(LOCK_FILE) ? JSON.parse(readFileSync(LOCK_FILE, "utf8")) : { version: 0, concepts: {} };
const missing = unrecorded(app, old);
if (missing.length) {
  console.error(`${missing.join(", ")} changed. Add an entry to src/changelog.ts naming ${missing.length > 1 ? "them" : "it"}: what changed for users, and why.`);
  process.exit(1);
}
writeFileSync(LOCK_FILE, JSON.stringify(lockFor(app), null, 2) + "\n");
console.log(`Locked ${app.concepts.length} concepts at changelog version ${app.changelog.at(-1)?.version ?? 0}`);
