import { choice, defineFlow, step } from "../kernel";
import { Document } from "../concepts/document";
import { Review } from "../concepts/review";
import { Suggestion } from "../concepts/suggestion";
import { Publication } from "../concepts/publication";
import { currentText, latest, told } from "./shared";

const { create } = Document.actions;
const { request, requestChanges, resubmit, approve } = Review.actions;
const { propose, accept } = Suggestion.actions;
const { publish } = Publication.actions;

export const publishADocument = defineFlow({
  id: "publish-a-document",
  title: "Get a document published",
  goal: "Nothing goes out without a second pair of eyes. A co-worker reviews your document. If they're happy, they approve it. If not, they suggest changes and approve once you've dealt with them. Then you publish.",
  steps: [
    step(create, { as: "ana", say: "Ana writes a new document", input: { title: "Q3 plan", body: "We will ship the beta in October." }, save: "doc" }),
    step(request, {
      as: "ana",
      say: "Ana asks Ben to review it",
      input: async (r, q) => ({ document: r.doc, revision: await latest(q, r.doc), reviewer: "ben" }),
      save: "review",
      expect: told("ben", "Ben", "asked you to review “Q3 plan”"),
    }),
    step(publish, {
      as: "ana",
      say: "Ana can't publish yet, because Ben hasn't approved it",
      input: currentText,
      fails: "A document needs an approved review before it can be published",
    }),
    choice("Ben reads it", {
      "Ben is happy": [
        step(approve, { as: "ben", say: "Ben approves it", input: (r) => ({ review: r.review }), expect: told("ana", "Ana", "approved “Q3 plan”") }),
      ],
      "Ben wants changes": [
        step(propose, {
          as: "ben",
          say: "Ben suggests a more realistic date",
          input: (r) => ({ document: r.doc, find: "October", replace: "early November" }),
          save: "suggestion",
        }),
        step(requestChanges, {
          as: "ben",
          say: "Ben asks Ana to take a look",
          input: (r) => ({ review: r.review, note: "October is too optimistic, see my suggestion." }),
          expect: told("ana", "Ana", "asked for changes to “Q3 plan”"),
        }),
        step(accept, {
          as: "ana",
          say: "Ana accepts Ben's suggestion",
          input: (r) => ({ suggestion: r.suggestion }),
          expect: { doc: 'The document now says "early November"', holds: async (q, r) => (await q(Document).get({ document: r.doc }))!.body.includes("early November") },
        }),
        step(resubmit, { as: "ana", say: "Ana sends the new version back to Ben", input: async (r, q) => ({ review: r.review, revision: await latest(q, r.doc) }) }),
        step(approve, { as: "ben", say: "Ben approves the new version", input: (r) => ({ review: r.review }) }),
      ],
    }),
    step(publish, {
      as: "ana",
      say: "Ana publishes it for the whole team",
      input: currentText,
      expect: {
        doc: "Everyone reads the approved text",
        holds: async (q, r) => (await q(Publication).get({ document: r.doc }))?.body === (await q(Document).get({ document: r.doc }))!.body,
      },
    }),
  ],
});
