/**
 * The tasks people come to the app to do, one file per flow, named after its id. Each flow runs as a domain
 * test, a UI test that takes screenshots, a generated guide, and an in-app tour. To add one, add a file
 * and list it here.
 */
import { step, type Query, type Refs } from "../kernel";
import { Document } from "../concepts/document";
import { Review } from "../concepts/review";
import { latest } from "./shared";
import { publishADocument } from "./publish-a-document";
import { updateAPublishedDocument } from "./update-a-published-document";

export const flows = [publishADocument, updateAPublishedDocument];

/** Principles refer to the revision under review as `revision`. */
const rememberRevision = async (q: Query, r: Refs) => ({ revision: await latest(q, r.document) });
const writeEssay = (body: string) =>
  step(Document.actions.create, { as: "ana", say: "Ana has written an essay", input: { title: "Essay", body }, save: "document", remember: rememberRevision });

/**
 * What each concept's principle needs before it can run in the full app. The principle then runs with all
 * the syncs and rules in place, which checks that the wiring hasn't broken the concept.
 */
export const contexts = {
  Review: [writeEssay("Draft")],
  Suggestion: [writeEssay("A very big idea")],
  // The essay's text matches the "text" Publication's principle publishes.
  Publication: [
    writeEssay("Draft"),
    step(Review.actions.request, {
      as: "ana",
      say: "Ana asks Ben to review it",
      input: (r) => ({ document: r.document, revision: r.revision, reviewer: "ben" }),
      save: "review",
    }),
    step(Review.actions.approve, { as: "ben", say: "Ben approves it", input: (r) => ({ review: r.review }) }),
  ],
};
