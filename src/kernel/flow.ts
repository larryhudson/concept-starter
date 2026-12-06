import type { Action, Actor } from "./concept";
import type { Query } from "./app";

/** Outputs of earlier steps, keyed by each step's `save` name. */
export type Refs = Record<string, any>;

export interface Step<I = any> {
  action: Action<I, any>;
  /** The person doing the step. */
  as: Actor;
  /** What happens, in the words of a guide. */
  say: string;
  /** The input, or a function of earlier outputs and the current state, such as "the document's current text". */
  input: I | ((refs: Refs, q: Query) => I | Promise<I>);
  /** Keep this step's output under this name for later steps. */
  save?: string;
  /** Keep values from the app's state for later steps, such as the revision this step created. */
  remember?: (q: Query, refs: Refs) => Refs | Promise<Refs>;
  /** This step shows a rule: it must be blocked with exactly this documented reason. */
  fails?: string;
  /**
   * What should be true once this step is done, including anything its "eventually" syncs did.
   * Checked in domain and UI tests, and shown in guides.
   */
  expect?: { doc: string; holds(q: Query, refs: Refs): boolean | Promise<boolean> };
}

/**
 * A point where a person decides how to go on, such as "Ben is happy" or "Ben wants changes".
 * Each option is a list of steps that starts with a step (so the tour can tell which option the
 * user took). Options rejoin the flow afterwards. Choices are only for people's decisions: anything
 * that depends on the app's state is a rule, and belongs in a concept or in wiring.ts.
 */
export interface Choice {
  say: string;
  options: Record<string, Item[]>;
}

export type Item = Step | Choice;

/** A task a user does across concepts. One definition drives domain tests, UI tests, screenshots, the guide, and the in-app tour. */
export interface Flow {
  id: string;
  title: string;
  /** Why someone does this, and why the app is set up this way. */
  goal: string;
  /**
   * Starting refs for a concept's principle, such as `{ document: "essay" }`. Alone, the principle uses
   * these. In the full app, its context steps (see `App.contexts`) save real ones under the same names.
   */
  given?: Refs;
  steps: Item[];
}

export function step<I>(action: Action<I, any>, rest: Omit<Step<NoInfer<I>>, "action">): Step<I> {
  return { action, ...rest };
}

export function choice(say: string, options: Record<string, Item[]>): Choice {
  return { say, options };
}

export function defineFlow(flow: Flow): Flow {
  return flow;
}

export const isChoice = (item: Item): item is Choice => "options" in item;

export async function resolveInput(step: Step, refs: Refs, q: Query): Promise<Record<string, any>> {
  return typeof step.input === "function" ? await step.input(refs, q) : step.input;
}

/** Every way through the items, one option per choice. `label` names the options taken, such as "Ben is happy". */
export function paths(items: Item[]): { label: string; steps: Step[] }[] {
  let out: { labels: string[]; steps: Step[] }[] = [{ labels: [], steps: [] }];
  for (const item of items) {
    if (!isChoice(item)) {
      out = out.map((p) => ({ labels: p.labels, steps: [...p.steps, item] }));
      continue;
    }
    out = out.flatMap((p) =>
      Object.entries(item.options).flatMap(([name, option]) =>
        paths(option).map((q) => ({ labels: [...p.labels, name, ...(q.label ? [q.label] : [])], steps: [...p.steps, ...q.steps] })),
      ),
    );
  }
  return out.map((p) => ({ label: p.labels.join(", then "), steps: p.steps }));
}

/** Every step anywhere in the items, in every option. */
export function stepsOf(items: Item[]): Step[] {
  return items.flatMap((item) => (isChoice(item) ? Object.values(item.options).flatMap(stepsOf) : [item]));
}

/** The step an option starts with. */
export function firstStep(items: Item[]): Step | undefined {
  const [first] = items;
  return first && !isChoice(first) ? first : undefined;
}

/**
 * Each step's number in guides and screenshot names: "3" for a main step, "4a.2" for the second step
 * of the first option of the choice at 4.
 */
export function stepNumbers(items: Item[], prefix = "", numbers = new Map<Step, string>()): Map<Step, string> {
  items.forEach((item, i) => {
    const n = `${prefix}${i + 1}`;
    if (isChoice(item)) Object.values(item.options).forEach((option, o) => stepNumbers(option, `${n}${"abcdefghij"[o]}.`, numbers));
    else numbers.set(item, n);
  });
  return numbers;
}

/**
 * The items in order, taking the given option at each choice. Stops at the first choice with no
 * option given, which is then the last item. The in-app tour walks this list.
 */
export function unfold(items: Item[], picks: string[]): Item[] {
  const out: Item[] = [];
  let next = 0;
  const walk = (list: Item[]): boolean => {
    for (const item of list) {
      if (!isChoice(item)) {
        out.push(item);
        continue;
      }
      const pick = picks[next];
      if (pick === undefined || !(pick in item.options)) {
        out.push(item);
        return false;
      }
      next++;
      if (!walk(item.options[pick])) return false;
    }
    return true;
  };
  walk(items);
  return out;
}
