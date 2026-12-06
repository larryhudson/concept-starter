import { z } from "zod";
import { action, defineConcept, sql, step, type Requirement } from "../kernel";

export type ReviewRow = {
  id: string;
  document: string;
  /** The version the reviewer is looking at, or approved. */
  revision: string;
  requester: string;
  reviewer: string;
  status: "requested" | "changes_requested" | "approved";
  note: string;
};

const get = (db: any, review: string) => db.one(sql`select * from reviews where id = ${review}`) as Promise<ReviewRow | undefined>;

const exists: Requirement<{ review: string }> = { doc: "That review doesn't exist", holds: async (db, i) => !!(await get(db, i.review)) };
const byReviewer: Requirement<{ review: string }> = {
  doc: "Only the reviewer can respond to a review",
  holds: async (db, i, actor) => (await get(db, i.review))!.reviewer === actor,
};
const awaitingResponse: Requirement<{ review: string }> = {
  doc: "This review isn't waiting for a response",
  holds: async (db, i) => (await get(db, i.review))!.status === "requested",
};

export const Review = defineConcept({
  name: "Review",
  audience: "core",
  purpose: "Get a co-worker's sign-off before something goes out",
  details:
    "You ask one co-worker to review the latest version of a document. They either approve it or ask for changes. If they ask for changes, you make them and send the new version back. You can still make small edits after an approval, and the page shows what changed since. Once you publish, the next version needs a new review.",
  migrations: [
    `create table reviews (
      seq bigserial,
      id text primary key,
      document text not null,
      revision text not null,
      requester text not null,
      reviewer text not null,
      status text not null check (status in ('requested', 'changes_requested', 'approved')),
      note text not null default '',
      constraint reviews_not_own_work check (reviewer <> requester));
    create unique index reviews_one_in_progress on reviews (document) where status <> 'approved';`,
  ],
  actions: {
    request: action({
      label: "Request review",
      doc: "Ask a co-worker to read this version of the document and approve it or ask for changes.",
      input: z.object({ document: z.string(), revision: z.string(), reviewer: z.string().min(1, "Choose a reviewer") }),
      subject: "document",
      requires: [
        { doc: "You can't review your own work", holds: async (_db, i, actor) => i.reviewer !== actor },
        {
          doc: "This document already has a review in progress",
          holds: async (db, i) => !(await db.one(sql`select 1 from reviews where document = ${i.document} and status <> 'approved'`)),
          // Two requests at once both pass the check above; the index stops the second.
          constraint: "reviews_one_in_progress",
        },
      ],
      async run(db, { document, revision, reviewer }, ctx) {
        const id = ctx.id();
        await db.run(sql`insert into reviews (id, document, revision, requester, reviewer, status)
          values (${id}, ${document}, ${revision}, ${ctx.actor}, ${reviewer}, 'requested')`);
        return id;
      },
    }),
    requestChanges: action({
      label: "Request changes",
      doc: "Send the document back to its author with a note saying what needs to change.",
      input: z.object({ review: z.string(), note: z.string().trim().min(1, "Say what needs to change") }),
      subject: "review",
      requires: [exists, byReviewer, awaitingResponse],
      async run(db, { review, note }) {
        await db.run(sql`update reviews set status = 'changes_requested', note = ${note} where id = ${review}`);
        return review;
      },
    }),
    resubmit: action({
      label: "Send back for review",
      doc: "Ask the reviewer to look at the latest version, after you've made their changes or edited it while they were reviewing.",
      input: z.object({ review: z.string(), revision: z.string() }),
      subject: "review",
      requires: [
        exists,
        {
          doc: "Only the person who asked for the review can send it back",
          holds: async (db, i, actor) => (await get(db, i.review))!.requester === actor,
        },
        {
          doc: "The reviewer hasn't asked for changes, and is already looking at this version",
          holds: async (db, i) => {
            const r = (await get(db, i.review))!;
            return r.status === "changes_requested" || (r.status === "requested" && r.revision !== i.revision);
          },
        },
      ],
      async run(db, { review, revision }) {
        await db.run(sql`update reviews set status = 'requested', revision = ${revision}, note = '' where id = ${review}`);
        return review;
      },
    }),
    approve: action({
      label: "Approve",
      doc: "Sign off on the version you're looking at.",
      input: z.object({ review: z.string() }),
      subject: "review",
      requires: [exists, byReviewer, awaitingResponse],
      async run(db, { review }) {
        await db.run(sql`update reviews set status = 'approved' where id = ${review}`);
        return review;
      },
    }),
  },
  queries: {
    get: (db, i: { review: string }) => get(db, i.review),
    /** A document's reviews, oldest first. The last one is the one that counts. */
    forDocument: (db, i: { document: string }) => db.all<ReviewRow>(sql`select * from reviews where document = ${i.document} order by seq`),
  },
  promises: [
    { doc: "Nobody reviews their own work", constraint: "reviews_not_own_work" },
    { doc: "A document has at most one review in progress", constraint: "reviews_one_in_progress" },
  ],
  principle: (a) => ({
    goal: "A document only gets a reviewer's sign-off once they're happy with it.",
    given: { document: "essay", revision: "essay-1" },
    steps: [
      step(a.request, {
        as: "ana",
        say: "Ana asks Ben to review her essay",
        input: (r) => ({ document: r.document, revision: r.revision, reviewer: "ben" }),
        save: "review",
      }),
      step(a.requestChanges, { as: "ben", say: "Ben asks for changes", input: (r) => ({ review: r.review, note: "Shorter intro" }) }),
      step(a.approve, {
        as: "ben",
        say: "Ben can't approve until Ana sends it back",
        input: (r) => ({ review: r.review }),
        fails: "This review isn't waiting for a response",
      }),
      step(a.resubmit, { as: "ana", say: "Ana makes the changes and sends it back", input: (r) => ({ review: r.review, revision: r.revision }) }),
      step(a.approve, { as: "ben", say: "Ben approves", input: (r) => ({ review: r.review }) }),
    ],
  }),
});
