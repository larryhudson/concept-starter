/**
 * What each concept promises users and the rest of the app, and the lock that makes every change to it
 * come with a changelog entry. `contract.lock.json` keeps a hash per concept and the changelog version
 * it was locked at. The browser never imports this file.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { connectionsOf, type App } from "./app";
import type { Action, Concept } from "./concept";
import { stepsOf } from "./flow";

/** Purpose, actions and their messages, promises, principle, and the syncs and rules the concept takes part in. */
export function contractOf(app: App, c: Concept): string {
  const { syncs, rules } = connectionsOf(app, c);
  return JSON.stringify({
    audience: c.audience,
    purpose: c.purpose,
    details: c.details ?? null,
    actions: (Object.values(c.actions) as Action[]).map((a) => ({
      id: a.id,
      label: a.label,
      doc: a.doc,
      by: a.by ?? "user",
      input: z.toJSONSchema(a.input, { io: "input", unrepresentable: "any" }),
      requires: (a.requires ?? []).map((r) => r.doc),
    })),
    queries: Object.keys(c.queries),
    promises: c.promises.map((p) => p.doc),
    principle: c.principle ? { goal: c.principle.goal, steps: stepsOf(c.principle.steps).map((s) => [s.action.id, s.as, s.say, s.fails ?? null]) } : null,
    syncs: syncs.map((s) => ({ name: s.name, doc: s.doc, when: s.when.map((a) => a.id), on: s.on, then: s.then.id, mode: s.mode })),
    rules: rules.map((r) => ({ doc: r.doc, on: r.on.map((a) => a.id) })),
  });
}

export interface Lock {
  /** The latest changelog version when the lock was written. */
  version: number;
  concepts: Record<string, string>;
}

export const LOCK_FILE = "contract.lock.json";

export function lockFor(app: App): Lock {
  return {
    version: app.changelog.at(-1)?.version ?? 0,
    concepts: Object.fromEntries(app.concepts.map((c) => [c.name, createHash("sha256").update(contractOf(app, c)).digest("hex").slice(0, 16)])),
  };
}

/** Concepts whose contract changed since the lock without a newer changelog entry naming them. */
export function unrecorded(app: App, old: Lock): string[] {
  const now = lockFor(app);
  const recorded = new Set(app.changelog.filter((c) => c.version > old.version).flatMap((c) => c.concepts));
  return Object.keys(now.concepts).filter((name) => now.concepts[name] !== old.concepts[name] && !recorded.has(name));
}
