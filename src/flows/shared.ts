import type { Query, Refs } from "../kernel";
import { Document } from "../concepts/document";
import { Notification } from "../concepts/notification";
import { Revision } from "../concepts/revision";

/** The id of the document's latest version. */
export const latest = async (q: Query, document: string) => (await q(Revision).latest({ document }))!.id;

/** Publish the document's latest version. */
export const currentText = async (r: Refs, q: Query) => ({
  document: r.doc,
  revision: await latest(q, r.doc),
  body: (await q(Document).get({ document: r.doc }))!.body,
});

/** An expectation that someone was sent a message containing `text`. */
export const told = (who: string, name: string, text: string) => ({
  doc: `${name} is told about it`,
  holds: async (q: Query) => (await q(Notification).inbox({ recipient: who })).some((n) => n.status === "sent" && n.message.includes(text)),
});
