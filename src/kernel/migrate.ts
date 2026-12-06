import type { App } from "./app";
import { sql, type Db } from "./db";

/** The kernel's own tables: applied migrations, the action log, and the outbox. */
const KERNEL = `
create schema if not exists kernel;
create table if not exists kernel.migrations (
  concept text not null, n int not null, applied_at timestamptz not null default now(), primary key (concept, n));
create table if not exists kernel.actions (
  seq bigserial primary key,
  id text not null unique,
  flow text not null,
  parent text,
  sync text,
  action text not null,
  actor text not null,
  input jsonb,
  output jsonb,
  outcome text not null check (outcome in ('returned', 'refused', 'failed')),
  error text,
  at timestamptz not null);
create index if not exists actions_flow on kernel.actions (flow);
create table if not exists kernel.outbox (
  seq bigserial primary key,
  id text not null unique,
  flow text not null,
  cause text not null,
  sync text not null,
  actor text not null,
  input jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'done', 'failed', 'dead')),
  attempts int not null default 0,
  run_after timestamptz not null,
  last_error text);
create index if not exists outbox_due on kernel.outbox (run_after) where status = 'pending';
`;

/**
 * Brings the database up to date: the kernel's tables, then each concept's schema and its migrations in
 * order. Safe to run on every start, from several servers at once.
 */
export async function migrate(app: App, db: Db) {
  await db.transaction(async (tx) => {
    await tx.exec("select pg_advisory_xact_lock(7243001)");
    await tx.script(KERNEL);
    for (const c of app.concepts) {
      await tx.exec(`create schema if not exists "${c.schema}"`);
      const applied = new Set((await tx.all(sql`select n from kernel.migrations where concept = ${c.name}`)).map((r) => r.n));
      for (const [i, migration] of c.migrations.entries()) {
        if (applied.has(i + 1)) continue;
        await tx.exec(`set local search_path to "${c.schema}"`);
        await tx.script(migration);
        await tx.run(sql`insert into kernel.migrations (concept, n) values (${c.name}, ${i + 1})`);
      }
    }
  });
}

/** Empties every concept's tables, the action log and the outbox. For tests and the dev "reset" button only. */
export async function reset(app: App, db: Db) {
  const schemas = ["kernel", ...app.concepts.map((c) => c.schema)];
  const tables = await db.all(sql`select format('%I.%I', table_schema, table_name) as name from information_schema.tables
    where table_schema = any(${schemas}) and table_type = 'BASE TABLE' and not (table_schema = 'kernel' and table_name = 'migrations')`);
  if (tables.length) await db.exec(`truncate ${tables.map((t) => t.name).join(", ")} restart identity`);
}
