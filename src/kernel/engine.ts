/**
 * Runs actions. One user action is one serializable transaction: the action, everything its "now" syncs
 * set off, the action log, the outbox rows for its "eventually" syncs, and the promise checks. If any
 * part is refused, nothing happens and the user sees why. The worker (worker.ts) runs the outbox later.
 */
import { conceptOf, type App, type Query, type Sync, type SyncEvent } from "./app";
import { Refusal, type Action, type Actor, type Concept } from "./concept";
import { constraintOf, sql, type Db } from "./db";

export interface RunOptions {
  now?: () => string;
  newId?: () => string;
  /** Outside services, such as a mailer. */
  ports?: Record<string, any>;
  /** Check promises after every step. On by default; production can turn it off and run `npm run audit` instead. */
  checkPromises?: boolean;
  /** Let system actions run directly, as in a concept's principle on its own. */
  allowSystem?: boolean;
  /** Continue an existing flow instead of starting one. */
  flow?: string;
}

/** One entry in the action log: what happened, who did it, and what caused it. */
export interface Logged {
  id: string;
  /** Everything one outside request caused, including work the worker did later, shares a flow. */
  flow: string;
  /** The action that caused this one, if a sync did. */
  parent: string | null;
  /** The sync that caused it. */
  sync: string | null;
  action: string;
  actor: Actor;
  input: unknown;
  output: unknown;
  outcome: "returned" | "refused" | "failed";
  error?: string | null;
  at: string;
}

export type Outcome = { ok: true; output: unknown; flow: string; actions: Logged[] } | { ok: false; error: string };

/** A promise was broken: a bug, not a user mistake. The step is undone and the error names the promise. */
export class BrokenPromise extends Error {}

interface Env {
  now: () => string;
  newId: () => string;
  ports: Record<string, any>;
  checkPromises: boolean;
  idempotencyKey?: string;
  fault?: (action: string) => boolean;
}

export const envOf = (o: RunOptions): Env => ({
  now: o.now ?? (() => new Date().toISOString()),
  newId: o.newId ?? (() => crypto.randomUUID()),
  ports: o.ports ?? {},
  checkPromises: o.checkPromises ?? true,
});

/** Concept code runs with its own schema on the search path, so its SQL names only its own tables. */
export function inSchema<T>(tx: Db, concept: Concept, fn: () => Promise<T>): Promise<T> {
  return tx.exclusive(async () => {
    await tx.exec(`set local search_path to "${concept.schema}"`);
    return fn();
  });
}

export function queryOf(_app: App, db: Db): Query {
  return ((concept: Concept) =>
    Object.fromEntries(
      Object.entries(concept.queries).map(([name, fn]) => [
        name,
        (input: unknown) => {
          const call = (tx: Db) => inSchema(tx, concept, () => (fn as any)(tx, input ?? {}));
          return db.inTransaction ? call(db) : db.transaction(call);
        },
      ]),
    )) as Query;
}

/**
 * Whether an actor may do an action with this input: the parsed input, or the documented reason not.
 * Order: the input, then the action's requirements in order, then the rules in wiring order.
 */
export async function check(
  app: App,
  tx: Db,
  action: Action,
  raw: unknown,
  actor: Actor,
  origin: "user" | "sync" = "user",
): Promise<{ input: any } | { reason: string }> {
  if (origin === "user" && action.by === "system") return { reason: `"${action.label}" happens automatically` };
  const parsed = action.input.safeParse(raw);
  if (!parsed.success) return { reason: parsed.error.issues[0].message };
  const input = parsed.data;
  const concept = conceptOf(app, action);
  for (const r of action.requires ?? []) {
    if (!(await inSchema(tx, concept, () => r.holds(tx, input, actor)))) return { reason: r.doc };
  }
  for (const r of app.rules) {
    if (r.on.some((a) => a.id === action.id) && !(await r.holds(input, actor, queryOf(app, tx)))) return { reason: r.doc };
  }
  return { input };
}

/** For the UI: why an actor can't do this right now, or null. Checks requirements and rules, not syncs. */
export async function can(app: App, db: Db, action: Action, raw: unknown, actor: Actor): Promise<string | null> {
  const verdict = await db.transaction((tx) => check(app, tx, action, raw, actor));
  return "reason" in verdict ? verdict.reason : null;
}

/** Runs a user's action and everything its "now" syncs set off, all or nothing. */
export async function perform(app: App, db: Db, action: Action, input: unknown, actor: Actor, opts: RunOptions = {}): Promise<Outcome> {
  if (!app.concepts.some((c) => c.name === action.concept)) throw new Error(`${action.id} is not part of ${app.name}`);
  const env = envOf(opts);
  const flow = opts.flow ?? env.newId();
  const log: Logged[] = [];
  try {
    const output = await db.transaction(async (tx) => {
      log.length = 0; // a retried transaction starts again
      const out = await exec(app, tx, env, action, input, actor, opts.allowSystem ? "sync" : "user", { flow, parent: null, sync: null }, log, 0);
      if (env.checkPromises) await enforcePromises(app, tx, log);
      return out;
    });
    return { ok: true, output, flow, actions: log };
  } catch (e) {
    const reason = refusalOf(app, e);
    if (reason === undefined) throw e;
    const entry: Logged = { id: env.newId(), flow, parent: null, sync: null, action: action.id, actor, input, output: null, outcome: "refused", error: reason, at: env.now() };
    await db.transaction((tx) => record(tx, entry));
    return { ok: false, error: reason };
  }
}

/** The message users should see for an error, if it's a refusal rather than a bug. */
export function refusalOf(app: App, e: unknown): string | undefined {
  if (e instanceof Refusal) return e.message;
  const constraint = constraintOf(e);
  if (!constraint) return undefined;
  for (const c of app.concepts) {
    for (const a of Object.values(c.actions) as Action[]) {
      const r = a.requires?.find((r) => r.constraint === constraint);
      if (r) return r.doc;
    }
    const p = c.promises.find((p) => "constraint" in p && p.constraint === constraint);
    if (p) throw new BrokenPromise(`${c.name} broke a promise: "${p.doc}"`);
  }
  return undefined;
}

export async function exec(
  app: App,
  tx: Db,
  env: Env,
  action: Action,
  raw: unknown,
  actor: Actor,
  origin: "user" | "sync",
  cause: Pick<Logged, "flow" | "parent" | "sync">,
  log: Logged[],
  depth: number,
): Promise<unknown> {
  if (depth > 20) throw new Error(`Syncs triggered by ${action.id} loop forever`);
  const verdict = await check(app, tx, action, raw, actor, origin);
  if ("reason" in verdict) throw new Refusal(verdict.reason);
  if (env.fault?.(action.id)) throw new Error(`Injected fault in ${action.id}`);
  const id = env.newId();
  const ctx = { actor, now: env.now, id: env.newId, ports: env.ports, idempotencyKey: env.idempotencyKey };
  const output = await inSchema(tx, conceptOf(app, action), () => action.run(tx, verdict.input, ctx));
  const entry: Logged = { id, ...cause, action: action.id, actor, input: verdict.input, output: output ?? null, outcome: "returned", at: env.now() };
  await record(tx, entry);
  log.push(entry);
  await fireSyncs(app, tx, env, action, "returned", { input: verdict.input, output, actor }, entry, log, depth);
  return output;
}

/** Runs or queues the syncs that react to this outcome of `action`. */
export async function fireSyncs(
  app: App,
  tx: Db,
  env: Env,
  action: Action,
  on: Sync["on"],
  event: SyncEvent,
  from: Logged,
  log: Logged[],
  depth: number,
) {
  for (const s of app.syncs) {
    if (s.on !== on || !s.when.some((a) => a.id === action.id)) continue;
    const result = await s.input(event, queryOf(app, tx));
    if (result == null) continue;
    for (const input of Array.isArray(result) ? result : [result]) {
      if (s.mode === "now") {
        await exec(app, tx, env, s.then, input, event.actor, "sync", { flow: from.flow, parent: from.id, sync: s.name }, log, depth + 1);
      } else {
        await tx.run(sql`insert into kernel.outbox (id, flow, cause, sync, actor, input, run_after)
          values (${env.newId()}, ${from.flow}, ${from.id}, ${s.name}, ${event.actor}, ${JSON.stringify(input)}::jsonb, ${env.now()})`);
      }
    }
  }
}

export async function record(tx: Db, e: Logged) {
  await tx.run(sql`insert into kernel.actions (id, flow, parent, sync, action, actor, input, output, outcome, error, at)
    values (${e.id}, ${e.flow}, ${e.parent}, ${e.sync}, ${e.action}, ${e.actor}, ${JSON.stringify(e.input ?? null)}::jsonb,
      ${JSON.stringify(e.output ?? null)}::jsonb, ${e.outcome}, ${e.error ?? null}, ${e.at})`);
}

/** Every promise that's broken right now, with the rows that break it. `npm run audit` runs this against production. */
export async function audit(app: App, db: Db, concepts = app.concepts): Promise<{ promise: string; rows: unknown[] }[]> {
  const run = async (tx: Db) => {
    const out: { promise: string; rows: unknown[] }[] = [];
    for (const c of concepts) {
      for (const p of c.promises) {
        if (!("sql" in p)) continue;
        const rows = await inSchema(tx, c, () => tx.exec(p.sql));
        if (rows.length) out.push({ promise: `${c.name}: ${p.doc}`, rows });
      }
    }
    for (const p of app.promises) {
      const rows = await tx.exec(p.sql);
      if (rows.length) out.push({ promise: `${app.name}: ${p.doc}`, rows });
    }
    return out;
  };
  return db.inTransaction ? run(db) : db.transaction(run);
}

/** Throws if a concept changed in `log`, or the app as a whole, broke a promise. */
export async function enforcePromises(app: App, tx: Db, log: Logged[]) {
  if (!log.length) return;
  const changed = new Set(log.map((l) => l.action.split(".")[0]));
  const [broken] = await audit(app, tx, app.concepts.filter((c) => changed.has(c.name)));
  if (broken) throw new BrokenPromise(`Broke a promise: "${broken.promise}"`);
}

export type { Env };
