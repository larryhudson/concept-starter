/**
 * Runs the outbox: the work "eventually" syncs queued. Each job runs in its own transaction with the job
 * row locked (`skip locked`, so several workers can share the outbox). A job either:
 * - returns: done;
 * - is refused: done, recorded as refused, and syncs that react to the refusal run;
 * - throws: retried later with backoff, and after `maxAttempts` recorded as failed, and syncs that react
 *   to the failure run (such as telling someone it didn't work). The job is then "failed".
 * A job is "dead" only when nobody can handle it: its sync no longer exists, or reacting to its failure
 * failed too. Dead jobs need a person; `npm run audit` lists them.
 * Marking the job done commits with the action's own changes, so a crash never loses or repeats a job's
 * database work. Outside calls can repeat, so actions pass `ctx.idempotencyKey` to outside services.
 */
import type { App } from "./app";
import { sql, type Db } from "./db";
import { enforcePromises, envOf, exec, fireSyncs, record, refusalOf, type Logged, type RunOptions } from "./engine";

export interface WorkerOptions extends RunOptions {
  maxAttempts?: number;
  /** Milliseconds to wait before the given attempt. */
  backoff?: (attempt: number) => number;
  /** Run jobs due by this time; the default is now. Tests drain everything with a far-off time. */
  dueBy?: string;
  /** For fault-injection tests: make an action throw on a given attempt. */
  fault?: (action: string, attempt: number) => boolean;
}

const defaultBackoff = (attempt: number) => Math.min(1000 * 2 ** attempt, 5 * 60_000);

/** Runs due jobs until none are left (or `limit`), and returns what they did. */
export async function runDueJobs(app: App, db: Db, opts: WorkerOptions = {}, limit = 100): Promise<Logged[]> {
  const done: Logged[] = [];
  for (let i = 0; i < limit; i++) {
    const ran = await db.transaction((tx) => runOne(app, tx, opts));
    if (ran === null) break;
    done.push(...ran);
  }
  return done;
}

/** Runs every job, however far off, including retries, until the outbox is empty. For tests and dev. */
export const drain = (app: App, db: Db, opts: WorkerOptions = {}) => runDueJobs(app, db, { ...opts, dueBy: "9999-12-31T00:00:00Z" }, 1000);

async function runOne(app: App, tx: Db, opts: WorkerOptions): Promise<Logged[] | null> {
  const base = envOf(opts);
  const job = await tx.one(sql`select * from kernel.outbox where status = 'pending' and run_after <= ${opts.dueBy ?? base.now()}
    order by seq limit 1 for update skip locked`);
  if (!job) return null;
  const log: Logged[] = [];
  const attempt: number = job.attempts + 1;
  const sync = app.syncs.find((s) => s.name === job.sync);
  if (!sync) {
    await tx.run(sql`update kernel.outbox set status = 'dead', attempts = ${attempt}, last_error = ${`No sync called ${job.sync} any more`} where id = ${job.id}`);
    return log;
  }
  const env = { ...base, idempotencyKey: job.id, fault: opts.fault && ((action: string) => opts.fault!(action, attempt)) };
  const cause = { flow: job.flow, parent: job.cause, sync: sync.name };
  try {
    await tx.savepoint(async () => {
      await exec(app, tx, env, sync.then, job.input, job.actor, "sync", cause, log, 0);
      if (env.checkPromises) await enforcePromises(app, tx, log);
    });
    await tx.run(sql`update kernel.outbox set status = 'done', attempts = ${attempt} where id = ${job.id}`);
    return log;
  } catch (e: any) {
    log.length = 0;
    let refusal: string | undefined;
    try {
      refusal = refusalOf(app, e);
    } catch {} // a broken promise counts as a failure
    const error = refusal ?? String(e?.message ?? e);
    if (refusal === undefined && attempt < (opts.maxAttempts ?? 5)) {
      const runAfter = new Date(Date.parse(base.now()) + (opts.backoff ?? defaultBackoff)(attempt)).toISOString();
      await tx.run(sql`update kernel.outbox set attempts = ${attempt}, last_error = ${error}, run_after = ${runAfter} where id = ${job.id}`);
      return log;
    }
    // Refused, or given up on: record the outcome, so syncs can react to it like any other action.
    const outcome = refusal === undefined ? "failed" : "refused";
    const entry: Logged = { id: base.newId(), ...cause, action: sync.then.id, actor: job.actor, input: job.input, output: null, outcome, error, at: base.now() };
    let status = refusal === undefined ? "failed" : "done";
    let lastError = error;
    try {
      await tx.savepoint(async () => {
        await record(tx, entry);
        log.push(entry);
        await fireSyncs(app, tx, base, sync.then, outcome, { input: job.input, output: null, actor: job.actor, error }, entry, log, 0);
      });
    } catch (handling: any) {
      log.length = 0;
      status = "dead";
      lastError = `${error}; then reacting to it failed: ${handling?.message ?? handling}`;
    }
    await tx.run(sql`update kernel.outbox set status = ${status}, attempts = ${attempt}, last_error = ${lastError} where id = ${job.id}`);
    return log;
  }
}

/** Polls the outbox in the background. Returns a function that stops it. */
export function startWorker(app: App, db: Db, opts: WorkerOptions & { intervalMs?: number } = {}) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await runDueJobs(app, db, opts);
    } catch (e) {
      console.error("worker:", e);
    } finally {
      busy = false;
    }
  }, opts.intervalMs ?? 1000);
  return () => clearInterval(timer);
}
