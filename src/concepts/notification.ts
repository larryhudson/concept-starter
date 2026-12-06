import { z } from "zod";
import { action, defineConcept, sql, step } from "../kernel";

export type NotificationRow = { id: string; recipient: string; message: string; status: "sent" | "failed"; error: string | null; at: string };

/** The outside service Notification uses. Production plugs in a real one; tests and dev use a fake. */
export interface Mailer {
  /** Must not send twice for the same key: the worker may retry after a crash. */
  send(message: { to: string; text: string; key: string }): Promise<void>;
}

export const Notification = defineConcept({
  name: "Notification",
  audience: "core",
  purpose: "Let people know when something needs their attention",
  details:
    "When something happens that someone needs to act on, such as a review request, they're emailed about it, and it shows in their inbox. Email can take a moment. If it can't be sent after several tries, the inbox says so.",
  ports: ["mailer"],
  migrations: [
    `create table notifications (
      seq bigserial,
      id text primary key,
      recipient text not null,
      message text not null,
      status text not null check (status in ('sent', 'failed')),
      error text,
      at timestamptz not null);`,
  ],
  actions: {
    send: action({
      label: "Send a notification",
      doc: "Email someone a message and keep it in their inbox.",
      by: "system",
      input: z.object({ recipient: z.string(), message: z.string() }),
      async run(db, { recipient, message }, ctx) {
        // An outside call: if it throws, the worker tries again later with the same key.
        await (ctx.ports.mailer as Mailer).send({ to: recipient, text: message, key: ctx.idempotencyKey ?? ctx.id() });
        const id = ctx.id();
        await db.run(sql`insert into notifications (id, recipient, message, status, at) values (${id}, ${recipient}, ${message}, 'sent', ${ctx.now()})`);
        return id;
      },
    }),
    recordFailure: action({
      label: "Record a failed notification",
      doc: "Show in someone's inbox that a message couldn't be emailed to them.",
      by: "system",
      input: z.object({ recipient: z.string(), message: z.string(), error: z.string() }),
      async run(db, { recipient, message, error }, ctx) {
        const id = ctx.id();
        await db.run(sql`insert into notifications (id, recipient, message, status, error, at)
          values (${id}, ${recipient}, ${message}, 'failed', ${error}, ${ctx.now()})`);
        return id;
      },
    }),
  },
  queries: {
    inbox: (db, i: { recipient: string }) => db.all<NotificationRow>(sql`select * from notifications where recipient = ${i.recipient} order by seq desc`),
  },
  principle: (a) => ({
    goal: "People hear about what needs them, and know when a message didn't get through.",
    steps: [
      step(a.send, { as: "ana", say: "Ben is told Ana wants a review", input: { recipient: "ben", message: "Ana asked you to review “Q3 plan”" } }),
      step(a.recordFailure, {
        as: "ana",
        say: "A message that couldn't be emailed still shows in his inbox",
        input: { recipient: "ben", message: "Ana published “Q3 plan”", error: "Mail server unavailable" },
      }),
    ],
  }),
});
