import { z } from "zod";
import { action, defineConcept, sql, step, type Requirement } from "../kernel";

type Row = { id: string; title: string; body: string; author: string };

const exists: Requirement<{ document: string }> = {
  doc: "That document doesn't exist",
  holds: async (db, i) => !!(await db.one(sql`select 1 from documents where id = ${i.document}`)),
};

export const Document = defineConcept({
  name: "Document",
  audience: "core",
  purpose: "A piece of writing that one person owns and keeps improving",
  details:
    "Only the person who created a document can change its text. Everyone else shapes it through suggestions, which the author accepts or rejects. Changes to a published document stay unpublished until it's published again.",
  migrations: [
    `create table documents (
      id text primary key,
      title text not null constraint documents_title check (btrim(title) <> ''),
      body text not null,
      author text not null,
      created_at timestamptz not null);`,
  ],
  actions: {
    create: action({
      label: "New document",
      doc: "Start a new document. You become its author.",
      input: z.object({ title: z.string().trim().min(1, "Give the document a title"), body: z.string() }),
      async run(db, { title, body }, ctx) {
        const id = ctx.id();
        await db.run(sql`insert into documents values (${id}, ${title}, ${body}, ${ctx.actor}, ${ctx.now()})`);
        return id;
      },
    }),
    edit: action({
      label: "Save",
      doc: "Replace the document's text with your new version.",
      input: z.object({ document: z.string(), body: z.string() }),
      subject: "document",
      requires: [
        exists,
        {
          doc: "Only the author can change a document",
          holds: async (db, i, actor) => !!(await db.one(sql`select 1 from documents where id = ${i.document} and author = ${actor}`)),
        },
      ],
      async run(db, { document, body }) {
        await db.run(sql`update documents set body = ${body} where id = ${document}`);
        return document;
      },
    }),
    applySuggestion: action({
      label: "Apply suggestion",
      doc: "Replace a passage with suggested wording.",
      by: "system",
      input: z.object({ document: z.string(), find: z.string(), replace: z.string() }),
      requires: [
        exists,
        {
          doc: "The suggested passage is no longer in the document",
          holds: async (db, i) => !!(await db.one(sql`select 1 from documents where id = ${i.document} and strpos(body, ${i.find}) > 0`)),
        },
      ],
      async run(db, { document, find, replace }) {
        const { body } = (await db.one<Row>(sql`select body from documents where id = ${document}`))!;
        await db.run(sql`update documents set body = ${body.replace(find, replace)} where id = ${document}`);
        return document;
      },
    }),
  },
  queries: {
    get: (db, i: { document: string }) => db.one<Row>(sql`select id, title, body, author from documents where id = ${i.document}`),
    all: (db) => db.all<Row>(sql`select id, title, body, author from documents order by created_at, id`),
  },
  promises: [{ doc: "Every document has a title", constraint: "documents_title" }],
  principle: (a) => ({
    goal: "The author writes and revises a document, and nobody else can change it behind their back.",
    steps: [
      step(a.create, { as: "ana", say: "Ana starts a document", input: { title: "Notes", body: "First draft" }, save: "doc" }),
      step(a.edit, { as: "ana", say: "Ana rewrites it", input: (r) => ({ document: r.doc, body: "Second draft" }) }),
      step(a.edit, {
        as: "ben",
        say: "Ben can't change Ana's document",
        input: (r) => ({ document: r.doc, body: "Ben's draft" }),
        fails: "Only the author can change a document",
      }),
    ],
  }),
});
