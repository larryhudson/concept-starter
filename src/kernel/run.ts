/** Runs flows and principles against the domain, without the UI: the core of the tests, guides and traces. */
import type { App } from "./app";
import type { Db } from "./db";
import { BrokenPromise, perform, queryOf, type Logged } from "./engine";
import { paths, resolveInput, stepNumbers, type Flow, type Refs, type Step } from "./flow";
import { reset } from "./migrate";
import { drain, type WorkerOptions } from "./worker";

/** What happened at one step: what ran straight away, what the worker did afterwards, and why it was blocked if it was. */
export interface TraceStep {
  step: Step;
  number: string;
  now: Logged[];
  later: Logged[];
  blocked?: string;
}

export interface FlowOptions extends WorkerOptions {
  /** Don't check `expect`s, such as when a fault-injection test makes outside services fail for good. */
  ignoreExpects?: boolean;
}

/** Ids and times that are the same on every run, so traces and guides are stable. */
export function deterministic() {
  let n = 0;
  let minutes = 0;
  return {
    newId: () => `id${++n}`,
    now: () => new Date(Date.UTC(2026, 0, 1, 9, minutes++)).toISOString(),
  };
}

/**
 * Runs one way through a flow (see `paths`) on an emptied database. After each step the worker drains the
 * outbox, so `expect` sees what "eventually" syncs did. Problems name steps by their number in the guide.
 */
export async function runPath(app: App, db: Db, flow: Flow, steps: Step[], opts: FlowOptions = {}) {
  await reset(app, db);
  const run = { ...deterministic(), ...opts };
  const numbers = stepNumbers(flow.steps);
  const refs: Refs = { ...flow.given };
  const q = queryOf(app, db);
  const trace: TraceStep[] = [];
  const result = (problem: string | null) => ({ problem, trace });
  for (const [i, step] of steps.entries()) {
    const number = numbers.get(step) ?? String(i + 1);
    const where = `Step ${number} of "${flow.title}" (${step.say})`;
    try {
      const out = await perform(app, db, step.action, await resolveInput(step, refs, q), step.as, run);
      const later = out.ok ? await drain(app, db, run) : [];
      trace.push(out.ok ? { step, number, now: out.actions, later } : { step, number, now: [], later, blocked: out.error });
      if (step.fails) {
        if (out.ok) return result(`${where} should have been blocked with "${step.fails}", but it worked`);
        if (out.error !== step.fails) return result(`${where} was blocked with "${out.error}" instead of "${step.fails}"`);
        continue;
      }
      if (!out.ok) return result(`${where} failed: ${out.error}`);
      if (step.save) refs[step.save] = out.output;
      if (step.remember) Object.assign(refs, await step.remember(q, refs));
      if (step.expect && !opts.ignoreExpects && !(await step.expect.holds(q, refs))) return result(`${where}: expected "${step.expect.doc}"`);
    } catch (e) {
      if (e instanceof BrokenPromise) return result(`${where}: ${e.message}`);
      throw e;
    }
  }
  return result(null);
}

/** Runs every way through a flow, and returns the first problem. */
export async function runFlow(app: App, db: Db, flow: Flow, opts: FlowOptions = {}): Promise<string | null> {
  for (const path of paths(flow.steps)) {
    const { problem } = await runPath(app, db, flow, path.steps, opts);
    if (problem) return path.label ? `If ${path.label}: ${problem}` : problem;
  }
  return null;
}
