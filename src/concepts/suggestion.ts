import { z } from "zod";
import { action, defineConcept, sql, step, type Requirement } from "../kernel";

export type SuggestionRow = { id: string; document: string; author: string; find: string; replace: string; status: "open" | "accepted" | "rejected" };

const get = (db: any, id: string) => db.one(sql`select * from suggestions where id = ${id}`) as Promise<SuggestionRow | undefined>;

const exists: Requirement<{ suggestion: string }> = {
  doc: "That suggestion doesn't exist",
  holds: async (db, i) => !!(await get(db, i.suggestion)),
};
const open: Requirement<{ suggestion: string }> = {
  doc: "This suggestion has already been resolved",
  holds: async (db, i) => (await get(db, i.suggestion))!.status === "open",
};

export const Suggestion = defineConcept({
  name: "Suggestion",
  audience: "core",
  purpose: "Propose new wording for someone else's writing, and let them decide",
  details: "A suggestion names a passage and the wording to put in its place. The document's author accepts it, which puts the new wording in, or rejects it.",
  migrations: [
    `create table suggestions (
      seq bigserial,
      id text primary key,
      document text not null,
      author text not null,
      find text not null constraint suggestions_find check (find <> ''),
      replace text not null,
      status text not null default 'open' check (status in ('open', 'accepted', 'rejected')));`,
  ],
  actions: {
    propose: action({
      label: "Suggest a change",
      doc: "Propose new wording for a passage. The author decides whether to take it.",
      input: z.object({ document: z.string(), find: z.string().min(1, "Say which passage to change"), replace: z.string() }),
      subject: "document",
      async run(db, { document, find, replace }, ctx) {
        const id = ctx.id();
        await db.run(sql`insert into suggestions (id, document, author, find, replace) values (${id}, ${document}, ${ctx.actor}, ${find}, ${replace})`);
        return id;
      },
    }),
    accept: action({
      label: "Accept",
      doc: "Take the suggested wording into the document.",
      input: z.object({ suggestion: z.string() }),
      subject: "suggestion",
      requires: [exists, open],
      async run(db, { suggestion }) {
        await db.run(sql`update suggestions set status = 'accepted' where id = ${suggestion}`);
        return suggestion;
      },
    }),
    reject: action({
      label: "Reject",
      doc: "Leave the document as it is and close the suggestion.",
      input: z.object({ suggestion: z.string() }),
      subject: "suggestion",
      requires: [exists, open],
      async run(db, { suggestion }) {
        await db.run(sql`update suggestions set status = 'rejected' where id = ${suggestion}`);
        return suggestion;
      },
    }),
  },
  queries: {
    get: (db, i: { suggestion: string }) => get(db, i.suggestion),
    forDocument: (db, i: { document: string }) => db.all<SuggestionRow>(sql`select * from suggestions where document = ${i.document} order by seq`),
  },
  promises: [
    { doc: "A suggestion always says which passage to change", constraint: "suggestions_find" },
  ],
  principle: (a) => ({
    goal: "Co-workers can improve a document without taking it out of its author's hands.",
    given: { document: "essay" },
    steps: [
      step(a.propose, {
        as: "ben",
        say: "Ben suggests better wording",
        input: (r) => ({ document: r.document, find: "very big", replace: "huge" }),
        save: "suggestion",
      }),
      step(a.accept, { as: "ana", say: "Ana accepts it", input: (r) => ({ suggestion: r.suggestion }) }),
      step(a.reject, {
        as: "ana",
        say: "Ana can't change her mind afterwards",
        input: (r) => ({ suggestion: r.suggestion }),
        fails: "This suggestion has already been resolved",
      }),
    ],
  }),
});
