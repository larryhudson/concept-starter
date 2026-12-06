/** Embedded Postgres (PGlite), for tests and local development. No server to install. */
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { Db } from "./db";

class PGliteDb extends Db {
  constructor(
    private readonly pg: PGlite | Transaction,
    readonly inTransaction: boolean,
    private readonly root?: PGlite,
  ) {
    super();
  }
  async exec(text: string, values: unknown[] = []) {
    return (await this.pg.query(text, values)).rows as any[];
  }
  async script(text: string) {
    await this.pg.exec(text);
  }
  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    if (this.inTransaction) throw new Error("Already in a transaction; use savepoint()");
    // PGlite has one connection, so transactions already run one at a time.
    return (this.root ?? (this.pg as PGlite)).transaction((tx) => fn(new PGliteDb(tx, true)));
  }
  async close() {
    await (this.pg as PGlite).close();
  }
}

/** `dataDir` keeps the data between runs (such as `./.data/dev`); without it the database is in memory. */
export async function pgliteDb(dataDir?: string): Promise<Db> {
  if (dataDir) (await import("node:fs")).mkdirSync(dataDir, { recursive: true });
  const pg = new PGlite(dataDir);
  await pg.waitReady;
  return new PGliteDb(pg, false);
}
