import { z } from "zod";
import { action, defineConcept, sql, step } from "../kernel";

export type PublishedRow = { document: string; revision: string; body: string; by: string; at: string };

export const Publication = defineConcept({
  name: "Publication",
  audience: "core",
  purpose: "Give everyone in the workspace a finished version to rely on, while the author works on the next one",
  details:
    "Publishing takes a copy of the document's latest version, and that copy is what everyone reads. The author can keep changing the document; their changes stay unpublished until they publish again. Each version you publish needs its own approval, though small edits made after an approval can go out with it.",
  migrations: [
    `create table published (
      document text primary key,
      revision text not null,
      body text not null,
      by text not null,
      at timestamptz not null);`,
  ],
  actions: {
    publish: action({
      label: "Publish",
      doc: "Make the document's current text the version everyone reads.",
      input: z.object({ document: z.string(), revision: z.string(), body: z.string() }),
      subject: "document",
      requires: [
        {
          doc: "This version is already published",
          holds: async (db, i) => !(await db.one(sql`select 1 from published where document = ${i.document} and body = ${i.body}`)),
        },
      ],
      async run(db, { document, revision, body }, ctx) {
        await db.run(sql`insert into published values (${document}, ${revision}, ${body}, ${ctx.actor}, ${ctx.now()})
          on conflict (document) do update set revision = excluded.revision, body = excluded.body, by = excluded.by, at = excluded.at`);
        return document;
      },
    }),
  },
  queries: {
    get: (db, i: { document: string }) => db.one<PublishedRow>(sql`select * from published where document = ${i.document}`),
  },
  principle: (a) => ({
    goal: "Readers always see a finished version, and only a new version replaces it.",
    given: { document: "essay", revision: "essay-1", text: "Draft" },
    steps: [
      step(a.publish, { as: "ana", say: "Ana publishes her essay", input: (r) => ({ document: r.document, revision: r.revision, body: r.text }) }),
      step(a.publish, {
        as: "ana",
        say: "Publishing the same text again does nothing new",
        input: (r) => ({ document: r.document, revision: r.revision, body: r.text }),
        fails: "This version is already published",
      }),
    ],
  }),
});
