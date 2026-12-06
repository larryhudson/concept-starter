import type { z } from "zod";
import type { Db } from "./db";
import type { Flow, Refs, Step } from "./flow";

/**
 * Who a concept is explained to.
 * - core: every user meets it; explained in tooltips and the help panel.
 * - advanced: users can dig into it; shown behind "Show advanced details".
 * - internal: a mechanism only the team needs (a sandbox, a cache); in the docs, never in the app.
 */
export type Audience = "core" | "advanced" | "internal";
export type Actor = string;

export interface Ctx {
  actor: Actor;
  now(): string;
  /** A new unique id. */
  id(): string;
  /** Outside services the app was started with, such as a mailer. Fakes in tests. */
  ports: Record<string, any>;
  /**
   * For actions an "eventually" sync started: the same key on every retry. Pass it to outside services
   * so a retry after a crash doesn't do the work twice.
   */
  idempotencyKey?: string;
}

/** A documented condition that must hold before an action runs. Its doc is the message users see. */
export interface Requirement<I> {
  doc: string;
  holds(db: Db, input: I, actor: Actor): Promise<boolean>;
  /**
   * A database constraint that enforces the same thing when two requests race past `holds` together.
   * If the action breaks it, users see this requirement's doc instead of a server error.
   */
  constraint?: string;
}

export interface ActionSpec<I, O> {
  /** The words on the button. Guides and tours refer to the action by this label. */
  label: string;
  /** What the action does, in the user's terms. */
  doc: string;
  input: z.ZodType<I>;
  /** "system" actions only happen through syncs, never directly from a user. */
  by?: "user" | "system";
  /** The input field naming the thing this action is about, such as "review". The UI marks its form with it. */
  subject?: string;
  requires?: Requirement<NoInfer<I>>[];
  /** Changes the concept's own tables. Throw `refuse(...)` to decline with a message. */
  run(db: Db, input: I, ctx: Ctx): Promise<O>;
}

export interface Action<I = any, O = any> extends ActionSpec<I, O> {
  id: string;
  concept: string;
  name: string;
}

/** A read of the concept's own tables. Syncs, rules, views and flows read concepts only through these. */
export type QueryFn<I = any, O = any> = (db: Db, input: I) => Promise<O>;

/**
 * Something always true of the concept's state. Either a SQL query that returns the rows that break it
 * (checked after every step and by `npm run audit`), or the name of a database constraint that enforces it.
 */
export type Guarantee = { doc: string; sql: string } | { doc: string; constraint: string };

export interface ConceptSpec<A extends Record<string, ActionSpec<any, any>>, Q extends Record<string, QueryFn>> {
  name: string;
  audience: Audience;
  /** Why the concept exists, in one sentence. Shown in tooltips. For internal concepts, the team's need. */
  purpose: string;
  /** A short explanation for the help panel. */
  details?: string;
  /** Migrations for the concept's own schema, in order. Append new ones; never edit applied ones. */
  migrations: string[];
  actions: A;
  queries: Q;
  promises?: Guarantee[];
  /** The concept's operational principle: a short scenario that shows how it delivers its purpose. Runs as a test. */
  principle?: (actions: Actions<A>) => { goal: string; given?: Refs; steps: Step[] };
  /** Outside services the concept's actions use, such as "mailer". */
  ports?: string[];
}

export type Actions<A> = { [K in keyof A]: A[K] extends ActionSpec<infer I, infer O> ? Action<I, O> : never };

export interface Concept<A = any, Q extends Record<string, QueryFn> = any> {
  name: string;
  /** The Postgres schema that holds its tables. */
  schema: string;
  audience: Audience;
  purpose: string;
  details?: string;
  migrations: string[];
  actions: Actions<A>;
  queries: Q;
  promises: Guarantee[];
  principle?: Flow;
  ports: string[];
}

/** Keeps an action's input type, so `run` and `requires` are checked against it. */
export const action = <I, O>(spec: ActionSpec<I, O>) => spec;

export function defineConcept<A extends Record<string, ActionSpec<any, any>>, Q extends Record<string, QueryFn>>(
  spec: ConceptSpec<A, Q>,
): Concept<A, Q> {
  for (const [name, a] of Object.entries(spec.actions)) Object.assign(a, { name, concept: spec.name, id: `${spec.name}.${name}` });
  const concept: Concept<A, Q> = {
    name: spec.name,
    schema: spec.name.toLowerCase(),
    audience: spec.audience,
    purpose: spec.purpose,
    details: spec.details,
    migrations: spec.migrations,
    actions: spec.actions as unknown as Actions<A>,
    queries: spec.queries,
    promises: spec.promises ?? [],
    ports: spec.ports ?? [],
  };
  if (spec.principle) {
    concept.principle = { id: `${spec.name}.principle`, title: `How ${spec.name.toLowerCase()}s work`, ...spec.principle(concept.actions) };
  }
  return concept;
}

/** Thrown from `run` to decline an action with a message for the user. */
export class Refusal extends Error {}
export const refuse = (message: string) => new Refusal(message);
