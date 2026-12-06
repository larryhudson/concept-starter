/** Postgres through node-postgres, for production. */
import pg from "pg";
import { Db } from "./db";

// Serialization failures and deadlocks: the transaction is safe to run again.
const RETRYABLE = new Set(["40001", "40P01"]);

class PgDb extends Db {
  constructor(
    private readonly pool: pg.Pool,
    private readonly client?: pg.PoolClient,
  ) {
    super();
  }
  get inTransaction() {
    return !!this.client;
  }
  async exec(text: string, values: unknown[] = []) {
    return (await (this.client ?? this.pool).query(text, values)).rows;
  }
  async script(text: string) {
    await (this.client ?? this.pool).query(text);
  }
  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    if (this.client) throw new Error("Already in a transaction; use savepoint()");
    for (let attempt = 1; ; attempt++) {
      const client = await this.pool.connect();
      try {
        // Every step is serializable, so rules that read several concepts can't be fooled by a concurrent change.
        await client.query("begin isolation level serializable");
        const out = await fn(new PgDb(this.pool, client));
        await client.query("commit");
        return out;
      } catch (e: any) {
        await client.query("rollback").catch(() => {});
        if (RETRYABLE.has(e?.code) && attempt < 5) continue;
        throw e;
      } finally {
        client.release();
      }
    }
  }
  async close() {
    await this.pool.end();
  }
}

export function pgDb(connectionString: string): Db {
  return new PgDb(new pg.Pool({ connectionString }));
}
