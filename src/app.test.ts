import { existsSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "./app";
import { defineApp, findAction, firstStep, isChoice, paths, perform, queryOf, reset, runFlow, runPath, stepsOf, audit, drain, type Db, type Item } from "./kernel";
import { testDb } from "./kernel/testing";
import { LOCK_FILE, unrecorded } from "./kernel/contract";
import { fakeMailer } from "./ports";
import { Document, Notification, Review, Revision } from "./app";

let db: Db;
beforeAll(async () => {
  db = await testDb(app);
});
afterAll(() => db.close());

const ports = () => ({ mailer: fakeMailer() });

for (const concept of app.concepts) {
  describe(concept.name, () => {
    const { principle } = concept;
    if (!principle) return;
    it(`works as described on its own: ${principle.goal}`, async () => {
      await reset(app, db);
      const alone = defineApp({ name: concept.name, concepts: [concept], people: app.people });
      expect(await runFlow(alone, db, principle, { allowSystem: true, ports: ports() })).toBeNull();
    });
    // Integrity: the rest of the app may narrow what a concept does, but its principle must still work.
    // Principles made only of system actions run through syncs, which the flows cover.
    if (stepsOf(principle.steps).some((s) => s.action.by !== "system")) {
      it("still works as described inside the app", async () => {
        const steps = [...(app.contexts[concept.name] ?? []), ...principle.steps];
        expect(await runFlow(app, db, { ...principle, steps }, { ports: ports() })).toBeNull();
      });
    }
  });
}

// One test for every way through each flow.
for (const flow of app.flows) {
  for (const path of paths(flow.steps)) {
    it(`flow: ${flow.title}${path.label ? ` (if ${path.label})` : ""}`, async () => {
      expect((await runPath(app, db, flow, path.steps, { ports: ports() })).problem).toBeNull();
      expect(await audit(app, db)).toEqual([]);
    });
  }
}

// Fault injection: make every action an "eventually" sync starts fail, for a while and for good. Whatever
// the outside world does, every flow still runs, no promise breaks, and nothing is left in the outbox.
const eventual = [...new Set(app.syncs.filter((s) => s.mode === "eventually").map((s) => s.then.id))];
for (const action of eventual) {
  for (const [how, fault] of [
    ["fails twice, then works", (a: string, attempt: number) => a === action && attempt <= 2],
    ["never works", (a: string) => a === action],
  ] as const) {
    it(`survives ${action} that ${how}`, async () => {
      for (const flow of app.flows) {
        for (const path of paths(flow.steps)) {
          const { problem } = await runPath(app, db, flow, path.steps, { ports: ports(), fault, ignoreExpects: how === "never works" });
          expect(problem).toBeNull();
          expect(await audit(app, db)).toEqual([]);
          expect(await db.all({ text: "select sync, last_error from kernel.outbox where status in ('pending', 'dead')", values: [] })).toEqual([]);
        }
      }
    });
  }
}

it("tells someone when an email couldn't be sent", async () => {
  await reset(app, db);
  const mailer = { async send() { throw new Error("Mail server unavailable"); } };
  const doc = await perform(app, db, Document.actions.create, { title: "Plan", body: "Hi" }, "ana");
  const revision = (await queryOf(app, db)(Revision).latest({ document: doc.ok ? (doc.output as string) : "" }))!.id;
  await perform(app, db, Review.actions.request, { document: (doc as any).output, revision, reviewer: "ben" }, "ana");
  await drain(app, db, { ports: { mailer } });
  const inbox = await queryOf(app, db)(Notification).inbox({ recipient: "ben" });
  expect(inbox.map((n) => [n.status, n.error])).toEqual([["failed", "Mail server unavailable"]]);
});

it("gives the documented reason when two requests race past a requirement", async () => {
  await reset(app, db);
  const doc = await perform(app, db, Document.actions.create, { title: "Plan", body: "Hi" }, "ana");
  const document = (doc as any).output as string;
  const revision = (await queryOf(app, db)(Revision).latest({ document }))!.id;
  // Skip the check, as a concurrent request would, so only the database constraint stands in the way.
  const request = { ...Review.actions.request, requires: [] };
  await perform(app, db, request, { document, revision, reviewer: "ben" }, "ana");
  const second = await perform(app, db, request, { document, revision, reviewer: "cat" }, "ana");
  expect(second).toEqual({ ok: false, error: "This document already has a review in progress" });
});

it("records every change to a concept in the changelog", () => {
  const problems: string[] = [];
  if (!app.changelog.every((c, i) => c.version === i + 1)) problems.push("Changelog versions should count up from 1");
  for (const c of app.changelog) {
    for (const v of c.supersedes ?? []) if (!(v >= 1 && v < c.version)) problems.push(`Change ${c.version} can only supersede earlier changes, not ${v}`);
    for (const name of c.concepts) if (!app.concepts.some((x) => x.name === name)) problems.push(`Change ${c.version} names unknown concept ${name}`);
  }
  const old = existsSync(LOCK_FILE) ? JSON.parse(readFileSync(LOCK_FILE, "utf8")) : { version: 0, concepts: {} };
  for (const name of unrecorded(app, old)) problems.push(`${name} changed since ${LOCK_FILE}. Add a changelog entry naming it, then run npm run lock.`);
  if (old.version !== (app.changelog.at(-1)?.version ?? 0) && !problems.length) problems.push(`Run npm run lock to record changelog version ${app.changelog.at(-1)?.version}.`);
  expect(problems).toEqual([]);
});

it("documents everything it shows to users", () => {
  const gaps: string[] = [];
  for (const c of app.concepts) {
    if (!c.purpose) gaps.push(`${c.name} has no purpose`);
    if (c.audience !== "internal" && !c.principle) gaps.push(`${c.name} has no principle`);
    for (const a of Object.values(c.actions) as any[]) if (!a.label || !a.doc) gaps.push(`${a.id} needs a label and a doc`);
  }
  const checkChoices = (flow: string, items: Item[]) => {
    for (const item of items.filter(isChoice)) {
      const options = Object.entries(item.options);
      if (options.length < 2) gaps.push(`${flow}: "${item.say}" needs at least two options`);
      for (const [name, option] of options) {
        if (!firstStep(option)) gaps.push(`${flow}: option "${name}" must start with a step, so the tour can tell it was taken`);
        checkChoices(flow, option);
      }
    }
  };
  for (const f of app.flows) checkChoices(f.id, f.steps);
  const referenced = [...app.syncs.flatMap((s) => [...s.when, s.then]), ...app.rules.flatMap((r) => r.on), ...app.flows.flatMap((f) => stepsOf(f.steps).map((s) => s.action))];
  for (const a of referenced) if (findAction(app, a.id) !== a) gaps.push(`${a.id} is used but not part of ${app.name}`);
  for (const f of app.flows) for (const s of stepsOf(f.steps)) if (!(s.as in app.people)) gaps.push(`${f.id}: unknown person ${s.as}`);
  for (const c of app.concepts) for (const p of c.ports) if (!(p in ports())) gaps.push(`${c.name} needs port ${p}, which tests don't provide`);
  expect(gaps).toEqual([]);
});
