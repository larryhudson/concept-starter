/**
 * The database interface the kernel and concepts use. It's plain Postgres: concepts write SQL against
 * their own schema. Two adapters implement it: PGlite (embedded Postgres, for tests and dev) in
 * `db-pglite.ts` and node-postgres (production) in `db-pg.ts`. Only the server and tests import those,
 * so the browser bundle never pulls in a database driver.
 */

/** A parameterised query. Build it with the `sql` tag, which turns `${value}` into `$1`, `$2`, … */
export interface Sql {
  text: string;
  values: unknown[];
}

export function sql(strings: TemplateStringsArray, ...values: unknown[]): Sql {
  return { text: strings.reduce((out, s, i) => out + `$${i}` + s), values };
}

export abstract class Db {
  /** True inside `transaction`. Concept code always runs in one. */
  abstract readonly inTransaction: boolean;
  abstract exec(text: string, values?: unknown[]): Promise<any[]>;
  /** Runs several statements, such as a migration. */
  abstract script(text: string): Promise<void>;
  /** Runs `fn` in a transaction (serializable, retried on conflicts) and commits unless it throws. */
  abstract transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  abstract close(): Promise<void>;

  all<T = any>(q: Sql): Promise<T[]> {
    return this.exec(q.text, q.values);
  }
  async one<T = any>(q: Sql): Promise<T | undefined> {
    return (await this.all<T>(q))[0];
  }
  async run(q: Sql): Promise<void> {
    await this.exec(q.text, q.values);
  }

  private queue: Promise<unknown> = Promise.resolve();
  /** Runs `fn` with nothing else on this connection in between, such as a search_path change and the query that relies on it. */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  private savepoints = 0;
  /** Inside a transaction: undo only what `fn` did if it throws, and rethrow. */
  async savepoint<T>(fn: () => Promise<T>): Promise<T> {
    const name = `sp_${++this.savepoints}`;
    await this.exec(`savepoint ${name}`);
    try {
      const out = await fn();
      await this.exec(`release savepoint ${name}`);
      return out;
    } catch (e) {
      await this.exec(`rollback to savepoint ${name}`);
      throw e;
    }
  }
}

/** Postgres error details the kernel relies on: the error code and the constraint that was broken. */
export const constraintOf = (e: unknown): string | undefined =>
  e && typeof e === "object" && "constraint" in e && ["23505", "23514", "23503", "23P01"].includes((e as any).code)
    ? ((e as any).constraint as string)
    : undefined;
