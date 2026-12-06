/**
 * How the concepts work together. Concepts never import each other; every connection lives here, so this
 * file answers "what else happens when I do X?" and "what else must be true?".
 * - Syncs "now" run in the same transaction; syncs "eventually" go through the outbox and are retried.
 * - Rules read other concepts (through views.ts where a fact is shared with the UI) and block actions.
 * - App promises are SQL over several concepts' schemas, checked after every step and by `npm run audit`.
 */
import { rule, sync, type Query } from "./kernel";
import { Document } from "./concepts/document";
import { Review } from "./concepts/review";
import { Suggestion } from "./concepts/suggestion";
import { Publication } from "./concepts/publication";
import { Revision } from "./concepts/revision";
import { Notification } from "./concepts/notification";
import { documentStatus } from "./views";
import { personName } from "./people";

const title = async (q: Query, document: string) => (await q(Document).get({ document }))?.title;

export const syncs = [
  sync({
    name: "apply-accepted-suggestion",
    doc: "Accepting a suggestion puts its wording into the document",
    when: Suggestion.actions.accept,
    then: Document.actions.applySuggestion,
    input: async ({ input }, q) => {
      const { document, find, replace } = (await q(Suggestion).get({ suggestion: input.suggestion }))!;
      return { document, find, replace };
    },
  }),
  sync({
    name: "keep-revisions",
    doc: "Every change to a document's text is kept as a revision",
    when: [Document.actions.create, Document.actions.edit, Document.actions.applySuggestion],
    then: Revision.actions.record,
    input: async ({ output }, q) => ({ document: output, body: (await q(Document).get({ document: output }))!.body }),
  }),
  sync({
    name: "notify-reviewer",
    doc: "The reviewer is told when someone asks them for a review",
    mode: "eventually",
    when: Review.actions.request,
    then: Notification.actions.send,
    input: async ({ input, actor }, q) => ({ recipient: input.reviewer, message: `${personName(actor)} asked you to review “${await title(q, input.document)}”` }),
  }),
  sync({
    name: "notify-author",
    doc: "The author is told when their reviewer approves or asks for changes",
    mode: "eventually",
    when: [Review.actions.approve, Review.actions.requestChanges],
    then: Notification.actions.send,
    input: async ({ output, actor }, q) => {
      const review = (await q(Review).get({ review: output }))!;
      const did = review.status === "approved" ? "approved" : "asked for changes to";
      return { recipient: review.requester, message: `${personName(actor)} ${did} “${await title(q, review.document)}”` };
    },
  }),
  sync({
    name: "record-failed-notification",
    doc: "If a notification can't be emailed after several tries, it shows as failed in the inbox",
    mode: "eventually",
    on: "failed",
    when: Notification.actions.send,
    then: Notification.actions.recordFailure,
    input: async ({ input, error }) => ({ ...input, error: error! }),
  }),
];

export const rules = [
  rule<{ document: string }>([Review.actions.request, Publication.actions.publish], {
    doc: "Only the document's author can do this",
    holds: async (i, actor, q) => (await q(Document).get({ document: i.document }))?.author === actor,
  }),
  rule(Suggestion.actions.propose, {
    doc: "Suggest changes to other people's documents; edit your own directly",
    holds: async (i, actor, q) => {
      const doc = await q(Document).get({ document: i.document });
      return !!doc && doc.author !== actor;
    },
  }),
  rule([Suggestion.actions.accept, Suggestion.actions.reject], {
    doc: "Only the document's author can accept or reject suggestions",
    holds: async (i, actor, q) => {
      const suggestion = await q(Suggestion).get({ suggestion: i.suggestion });
      return !suggestion || (await q(Document).get({ document: suggestion.document }))?.author === actor;
    },
  }),
  rule(Review.actions.approve, {
    doc: "Accept or reject every suggestion before approving",
    holds: async (i, _actor, q) => {
      const review = await q(Review).get({ review: i.review });
      return !review || !(await q(Suggestion).forDocument({ document: review.document })).some((s) => s.status === "open");
    },
  }),
  rule(Publication.actions.publish, {
    doc: "A document needs an approved review before it can be published",
    holds: async (i, _actor, q) => (await documentStatus(q, i.document)).review?.status === "approved",
  }),
  rule(Publication.actions.publish, {
    doc: "This version needs a new review, because the last approval has already been published",
    holds: async (i, _actor, q) => !(await documentStatus(q, i.document)).approvalPublished,
  }),
  rule(Publication.actions.publish, {
    doc: "Only the document's latest version can be published",
    holds: async (i, _actor, q) => {
      const { latest } = await documentStatus(q, i.document);
      return latest?.id === i.revision && latest.body === i.body;
    },
  }),
  rule(Review.actions.request, {
    doc: "Ask for a review of the document's latest version",
    holds: async (i, _actor, q) => (await documentStatus(q, i.document)).latest?.id === i.revision,
  }),
  rule(Review.actions.resubmit, {
    doc: "Ask for a review of the document's latest version",
    holds: async (i, _actor, q) => {
      const review = await q(Review).get({ review: i.review });
      return !review || (await documentStatus(q, review.document)).latest?.id === i.revision;
    },
  }),
];

/** What the whole app promises. Each query returns the rows that break the promise, so none should come back. */
export const promises = [
  {
    doc: "A document's text is always its latest revision",
    sql: `select d.id from document.documents d
      left join lateral (select body from revision.revisions r where r.document = d.id order by n desc limit 1) latest on true
      where latest.body is distinct from d.body`,
  },
  {
    doc: "Only a document's author ever changes its text",
    sql: `select r.id from revision.revisions r join document.documents d on d.id = r.document where r.by <> d.author`,
  },
  {
    doc: "What everyone reads is one of the document's revisions",
    sql: `select p.document from publication.published p
      where not exists (select 1 from revision.revisions r where r.id = p.revision and r.document = p.document and r.body = p.body)`,
  },
  {
    doc: "Every review is for one of its document's revisions",
    sql: `select v.id from review.reviews v
      where not exists (select 1 from revision.revisions r where r.id = v.revision and r.document = v.document)`,
  },
];
