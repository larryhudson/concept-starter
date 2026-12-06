/**
 * Tests for the rules and requirements that flows don't need to show. Each scenario is written like a
 * flow and runs against the domain; its `fails` steps must be blocked with exactly that message.
 * The last test checks that every message users can be blocked with is shown somewhere: in a flow,
 * a principle, or here. Without it, a rule could stop working with every other check still green.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { app } from "./app";
import { defineFlow, runFlow, step, stepsOf, type Db, type Query, type Refs } from "./kernel";
import { testDb } from "./kernel/testing";
import { fakeMailer } from "./ports";
import { Document } from "./concepts/document";
import { Review } from "./concepts/review";
import { Suggestion } from "./concepts/suggestion";
import { Publication } from "./concepts/publication";
import { currentText, latest } from "./flows/shared";

const { create, edit } = Document.actions;
const { request, requestChanges, resubmit, approve } = Review.actions;
const { propose, accept, reject } = Suggestion.actions;
const { publish } = Publication.actions;

const write = step(create, { as: "ana", say: "Ana writes a document", input: { title: "Notes", body: "First draft" }, save: "doc" });
const askBen = step(request, {
  as: "ana",
  say: "Ana asks Ben to review it",
  input: async (r, q) => ({ document: r.doc, revision: await latest(q, r.doc), reviewer: "ben" }),
  save: "review",
});
const rememberFirst = async (q: Query, r: Refs) => ({ first: await latest(q, r.doc) });

const scenarios = [
  defineFlow({
    id: "only-the-author-decides",
    title: "Only the author decides what happens to a document",
    goal: "Co-workers can suggest and review, but the author decides what goes in and what goes out.",
    steps: [
      write,
      step(request, {
        as: "ben",
        say: "Ben can't ask for a review of Ana's document",
        input: async (r, q) => ({ document: r.doc, revision: await latest(q, r.doc), reviewer: "cat" }),
        fails: "Only the document's author can do this",
      }),
      step(propose, {
        as: "ana",
        say: "Ana can't suggest changes to her own document",
        input: (r) => ({ document: r.doc, find: "First", replace: "Second" }),
        fails: "Suggest changes to other people's documents; edit your own directly",
      }),
      step(propose, { as: "ben", say: "Ben suggests a change", input: (r) => ({ document: r.doc, find: "First", replace: "Rough" }), save: "suggestion" }),
      step(accept, {
        as: "cat",
        say: "Cat can't accept Ben's suggestion",
        input: (r) => ({ suggestion: r.suggestion }),
        fails: "Only the document's author can accept or reject suggestions",
      }),
      step(reject, {
        as: "cat",
        say: "Nor reject it",
        input: (r) => ({ suggestion: r.suggestion }),
        fails: "Only the document's author can accept or reject suggestions",
      }),
      step(reject, {
        as: "ana",
        say: "Ana rejects it",
        input: (r) => ({ suggestion: r.suggestion }),
        expect: { doc: "The document is unchanged", holds: async (q, r) => (await q(Document).get({ document: r.doc }))!.body === "First draft" },
      }),
      askBen,
      step(approve, { as: "ben", say: "Ben approves it", input: (r) => ({ review: r.review }) }),
      step(publish, { as: "ben", say: "Ben can't publish Ana's document", input: currentText, fails: "Only the document's author can do this" }),
    ],
  }),
  defineFlow({
    id: "one-review-at-a-time",
    title: "A document has one review at a time, by someone else",
    goal: "Each review is between the author and one co-worker, about the latest version.",
    steps: [
      write,
      step(request, {
        as: "ana",
        say: "Ana can't review her own document",
        input: async (r, q) => ({ document: r.doc, revision: await latest(q, r.doc), reviewer: "ana" }),
        fails: "You can't review your own work",
      }),
      askBen,
      step(request, {
        as: "ana",
        say: "Ana can't ask Cat as well while Ben is reviewing",
        input: async (r, q) => ({ document: r.doc, revision: await latest(q, r.doc), reviewer: "cat" }),
        fails: "This document already has a review in progress",
      }),
      step(approve, { as: "cat", say: "Cat can't respond to Ben's review", input: (r) => ({ review: r.review }), fails: "Only the reviewer can respond to a review" }),
      step(resubmit, {
        as: "cat",
        say: "Nor send it back",
        input: async (r, q) => ({ review: r.review, revision: await latest(q, r.doc) }),
        fails: "Only the person who asked for the review can send it back",
      }),
      step(resubmit, {
        as: "ana",
        say: "Ana has nothing new to send Ben",
        input: async (r, q) => ({ review: r.review, revision: await latest(q, r.doc) }),
        fails: "The reviewer hasn't asked for changes, and is already looking at this version",
      }),
      step(propose, { as: "ben", say: "Ben suggests a change", input: (r) => ({ document: r.doc, find: "First", replace: "Rough" }), save: "suggestion" }),
      step(approve, {
        as: "ben",
        say: "Ben can't approve while his suggestion is open",
        input: (r) => ({ review: r.review }),
        fails: "Accept or reject every suggestion before approving",
      }),
      step(accept, { as: "ana", say: "Ana accepts it", input: (r) => ({ suggestion: r.suggestion }), remember: rememberFirst }),
      step(edit, { as: "ana", say: "Ana edits it again", input: (r) => ({ document: r.doc, body: "Rough draft, tidied" }) }),
      step(resubmit, {
        as: "ana",
        say: "Ana can't send Ben a version that's already out of date",
        input: (r) => ({ review: r.review, revision: r.first }),
        fails: "Ask for a review of the document's latest version",
      }),
      step(resubmit, { as: "ana", say: "Ana sends Ben the latest version", input: async (r, q) => ({ review: r.review, revision: await latest(q, r.doc) }) }),
      step(approve, { as: "ben", say: "Ben approves it", input: (r) => ({ review: r.review }) }),
      step(request, {
        as: "ana",
        say: "Ana asks Cat for a second opinion",
        input: async (r, q) => ({ document: r.doc, revision: await latest(q, r.doc), reviewer: "cat" }),
      }),
      step(publish, {
        as: "ana",
        say: "Ana can't publish while Cat is reviewing, even though Ben approved",
        input: currentText,
        fails: "A document needs an approved review before it can be published",
      }),
    ],
  }),
  defineFlow({
    id: "only-the-latest-version",
    title: "Reviews and publishing are for the latest version",
    goal: "Nobody reviews or publishes a version the author has already moved on from.",
    steps: [
      { ...write, remember: rememberFirst },
      step(edit, { as: "ana", say: "Ana rewrites it", input: (r) => ({ document: r.doc, body: "Second draft" }) }),
      step(request, {
        as: "ana",
        say: "Ana can't ask for a review of the first draft",
        input: (r) => ({ document: r.doc, revision: r.first, reviewer: "ben" }),
        fails: "Ask for a review of the document's latest version",
      }),
      askBen,
      step(approve, { as: "ben", say: "Ben approves it", input: (r) => ({ review: r.review }) }),
      step(publish, {
        as: "ana",
        say: "Ana can't publish the first draft",
        input: (r) => ({ document: r.doc, revision: r.first, body: "First draft" }),
        fails: "Only the document's latest version can be published",
      }),
    ],
  }),
  defineFlow({
    id: "things-that-dont-exist",
    title: "Nobody can act on something that doesn't exist",
    goal: "Links to documents, reviews and suggestions that aren't there are refused.",
    steps: [
      step(edit, { as: "ana", say: "Ana can't edit a missing document", input: { document: "missing", body: "Hello" }, fails: "That document doesn't exist" }),
      step(requestChanges, {
        as: "ben",
        say: "Ben can't respond to a missing review",
        input: { review: "missing", note: "Shorter" },
        fails: "That review doesn't exist",
      }),
      step(accept, { as: "ana", say: "Ana can't accept a missing suggestion", input: { suggestion: "missing" }, fails: "That suggestion doesn't exist" }),
    ],
  }),
];

let db: Db;
beforeAll(async () => {
  db = await testDb(app);
});
afterAll(() => db.close());

for (const scenario of scenarios) {
  it(scenario.title, async () => {
    expect(await runFlow(app, db, scenario, { ports: { mailer: fakeMailer() } })).toBeNull();
  });
}

it("shows every message users can be blocked with", () => {
  const shown = new Set(
    [...app.flows, ...scenarios, ...app.concepts.flatMap((c) => (c.principle ? [c.principle] : []))]
      .flatMap((f) => stepsOf(f.steps))
      .concat(Object.values(app.contexts).flat())
      .map((s) => s.fails),
  );
  const messages = [
    ...app.rules.map((r) => r.doc),
    ...app.concepts.flatMap((c) => (Object.values(c.actions) as any[]).filter((a) => a.by !== "system").flatMap((a) => (a.requires ?? []).map((r: { doc: string }) => r.doc))),
  ];
  expect([...new Set(messages)].filter((m) => !shown.has(m))).toEqual([]);
});
