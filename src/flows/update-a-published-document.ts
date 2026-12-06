import { defineFlow, step, type Query, type Refs } from "../kernel";
import { Document } from "../concepts/document";
import { Review } from "../concepts/review";
import { Publication } from "../concepts/publication";
import { currentText, latest } from "./shared";

const { create, edit } = Document.actions;
const { request, approve } = Review.actions;
const { publish } = Publication.actions;

const DRAFT = "Dear customers, the beta is hear.";
const FIRST = "Dear customers, the beta is here.";
const SECOND = "Dear customers, the beta is here, and it now works offline.";
const readersSee = (text: string) => ({
  doc: `Everyone reads "${text}"`,
  holds: async (q: Query, r: Refs) => (await q(Publication).get({ document: r.doc }))?.body === text,
});

export const updateAPublishedDocument = defineFlow({
  id: "update-a-published-document",
  title: "Update a published document",
  goal: "Documents need fixing and updating, but readers should see text a co-worker has signed off on. Small fixes after an approval can go out with it, and the page shows what changed since. Once a version is published, the next one needs its own review, and everyone keeps reading the published version until then.",
  steps: [
    step(create, { as: "ana", say: "Ana writes a new document", input: { title: "Launch email", body: DRAFT }, save: "doc" }),
    step(request, {
      as: "ana",
      say: "Ana asks Ben to review it",
      input: async (r, q) => ({ document: r.doc, revision: await latest(q, r.doc), reviewer: "ben" }),
      save: "review",
    }),
    step(approve, { as: "ben", say: "Ben approves it", input: (r) => ({ review: r.review }) }),
    step(edit, { as: "ana", say: "Ana spots a typo and fixes it, which doesn't need another review", input: (r) => ({ document: r.doc, body: FIRST }) }),
    step(publish, { as: "ana", say: "Ana publishes it with the fix", input: currentText, expect: readersSee(FIRST) }),
    step(edit, {
      as: "ana",
      say: "Later, Ana starts a new version. Nobody is reviewing it yet",
      input: (r) => ({ document: r.doc, body: SECOND }),
      expect: {
        doc: "Ben's review is still the approval of the published version",
        holds: async (q, r) => (await q(Review).forDocument({ document: r.doc })).at(-1)?.status === "approved",
      },
    }),
    step(publish, {
      as: "ana",
      say: "Ana can't publish the new version until someone reviews it",
      input: currentText,
      fails: "This version needs a new review, because the last approval has already been published",
    }),
    step(request, {
      as: "ana",
      say: "Ana asks Ben to review the new version",
      input: async (r, q) => ({ document: r.doc, revision: await latest(q, r.doc), reviewer: "ben" }),
      save: "review",
    }),
    step(approve, { as: "ben", say: "Ben approves the new version", input: (r) => ({ review: r.review }), expect: readersSee(FIRST) }),
    step(publish, { as: "ana", say: "Ana publishes the new version", input: currentText, expect: readersSee(SECOND) }),
  ],
});
