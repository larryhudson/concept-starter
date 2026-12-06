import type { Action, Actor, Concept, QueryFn } from "./concept";
import type { Flow, Step } from "./flow";

export interface Person {
  name: string;
  role: string;
}

type Bound<Q> = { [K in keyof Q]: Q[K] extends (db: any, input: infer I) => Promise<infer O> ? (input: I) => Promise<O> : never };

/** Reads another concept through its queries, for syncs, rules, views and flows. Concepts never read each other. */
export type Query = <Q extends Record<string, QueryFn>>(concept: Concept<any, Q>) => Bound<Q>;

/** What a sync sees of the action that set it off. `error` is set when it was refused or failed. */
export interface SyncEvent<I = any, O = any> {
  input: I;
  output: O;
  actor: Actor;
  error?: string;
}

/**
 * When `when` ends with outcome `on`, `then` follows.
 * - mode "now": in the same transaction. If `then` is refused, the whole step is undone and the user
 *   sees why. Use it when both concepts live in this database and the follow-on is quick.
 * - mode "eventually": queued in the outbox and run by the worker after the step commits, retried until
 *   it works or gives up ("failed"). Use it for outside services and slow work. Readers can see the
 *   state in between, so design the concept's state to say so.
 */
export interface Sync {
  /** A stable name. Queued work refers to it, so renaming a sync with work in flight drops that work. */
  name: string;
  doc: string;
  when: Action[];
  on: "returned" | "refused" | "failed";
  then: Action;
  mode: "now" | "eventually";
  /** The input for `then`: one, several (it runs once for each), or null to skip. */
  input(event: SyncEvent, q: Query): Promise<unknown | unknown[] | null>;
}

/** A precondition that reads other concepts. Its doc is the message users see. */
export interface Rule {
  doc: string;
  on: Action[];
  holds(input: any, actor: Actor, q: Query): Promise<boolean>;
}

/** One entry in the app's design journal. One change, one entry, however many concepts it touches. */
export interface Change {
  version: number;
  date: string;
  /** added: a new concept. changed: users can notice it. breaking: something users relied on works differently. */
  kind: "added" | "changed" | "breaking";
  /** The concepts whose contract this change touches. */
  concepts: string[];
  /** What changed, in the user's words. Shown in "What's changed". */
  summary: string;
  /** Why, so nobody undoes it by accident. */
  why: string;
  /** Earlier entries this makes untrue. They stay in the journal, marked as replaced. */
  supersedes?: number[];
}

export interface App {
  name: string;
  people: Record<Actor, Person>;
  concepts: Concept[];
  syncs: Sync[];
  rules: Rule[];
  /** Promises about the whole app: SQL that returns the rows breaking them, using schema-qualified tables. */
  promises: { doc: string; sql: string }[];
  flows: Flow[];
  /** For each concept, the steps that set up what its principle needs in the full app, such as a document to review. */
  contexts: Record<string, Step[]>;
  changelog: Change[];
}

export function defineApp(app: Pick<App, "name" | "concepts"> & Partial<App>): App {
  const full = { people: {}, syncs: [], rules: [], promises: [], flows: [], contexts: {}, changelog: [], ...app };
  for (const s of full.syncs) {
    if (s.mode === "now" && s.on !== "returned") throw new Error(`${s.name}: only "eventually" syncs can react to refusals and failures`);
  }
  const names = full.syncs.map((s) => s.name);
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) throw new Error(`Two syncs are called ${dup}`);
  return full;
}

export function sync<I, O, J>(spec: {
  name: string;
  doc: string;
  when: Action<I, O> | Action<any, O>[];
  then: Action<J, any>;
  mode?: Sync["mode"];
  on?: Sync["on"];
  input(event: SyncEvent<I, O>, q: Query): Promise<J | J[] | null>;
}): Sync {
  return { mode: "now", on: "returned", ...spec, when: Array.isArray(spec.when) ? spec.when : [spec.when] };
}

export function rule<I>(on: Action<I> | Action<I>[], spec: { doc: string; holds(input: I, actor: Actor, q: Query): Promise<boolean> }): Rule {
  return { doc: spec.doc, on: Array.isArray(on) ? on : [on], holds: spec.holds };
}

export function findAction(app: App, id: string): Action | undefined {
  const [concept, name] = id.split(".");
  return app.concepts.find((c) => c.name === concept)?.actions[name];
}

export const conceptOf = (app: App, action: Action) => app.concepts.find((c) => c.name === action.concept)!;

/** The syncs and rules a concept takes part in, for its docs and contract. */
export function connectionsOf(app: App, concept: Concept) {
  const touches = (a: Action) => a.concept === concept.name;
  return {
    syncs: app.syncs.filter((s) => s.when.some(touches) || touches(s.then)),
    rules: app.rules.filter((r) => r.on.some(touches)),
  };
}

/** The changelog entry that made this one untrue, if any. */
export const supersededBy = (log: Change[], version: number) => log.find((c) => c.supersedes?.includes(version));
