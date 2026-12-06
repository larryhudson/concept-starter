import { z } from "zod";
import { action, defineConcept, sql, step } from "../kernel";

export type RevisionRow = { id: string; document: string; n: number; body: string; by: string; at: string };

export const Revision = defineConcept({
  name: "Revision",
  audience: "advanced",
  purpose: "Keep every earlier version of a document, so nothing is ever lost",
  details:
    "Each time a document's text changes, whether you save it or accept a suggestion, the new text is kept as a revision. You never create revisions yourself. Reviews and publications each say which revision they were for.",
  migrations: [
    `create table revisions (
      id text primary key,
      document text not null,
      n int not null,
      body text not null,
      by text not null,
      at timestamptz not null,
      unique (document, n));
    create function revisions_append_only() returns trigger language plpgsql as $$
    begin
      raise exception 'Revisions are never changed or removed' using errcode = 'check_violation', constraint = 'revisions_append_only';
    end $$;
    create trigger revisions_append_only before update or delete on revisions for each row execute function revisions_append_only();`,
  ],
  actions: {
    record: action({
      label: "Keep a revision",
      doc: "Keep a copy of the document's text as it is now.",
      by: "system",
      input: z.object({ document: z.string(), body: z.string() }),
      async run(db, { document, body }, ctx) {
        const id = ctx.id();
        await db.run(sql`insert into revisions values (${id}, ${document},
          (select coalesce(max(n), 0) + 1 from revisions where document = ${document}), ${body}, ${ctx.actor}, ${ctx.now()})`);
        return id;
      },
    }),
  },
  queries: {
    /** Every revision of a document, oldest first. */
    list: (db, i: { document: string }) => db.all<RevisionRow>(sql`select * from revisions where document = ${i.document} order by n`),
    latest: (db, i: { document: string }) => db.one<RevisionRow>(sql`select * from revisions where document = ${i.document} order by n desc limit 1`),
  },
  promises: [{ doc: "Earlier revisions are never changed or removed", constraint: "revisions_append_only" }],
  principle: (a) => ({
    goal: "You can always see how a document got to where it is.",
    steps: [
      step(a.record, { as: "ana", say: "The first draft is kept", input: { document: "essay", body: "Draft one" } }),
      step(a.record, { as: "ana", say: "So is the second", input: { document: "essay", body: "Draft two" } }),
    ],
  }),
});
