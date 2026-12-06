/**
 * Facts that combine several concepts, such as "the approval has already been published". The rules in
 * wiring.ts and the UI's page data both come from here, so what the app enforces and what it shows can't
 * drift apart. Like wiring, views only read concepts, through their queries.
 */
import type { Query } from "./kernel";
import { Document } from "./concepts/document";
import { Notification } from "./concepts/notification";
import { Publication } from "./concepts/publication";
import { Review } from "./concepts/review";
import { Revision } from "./concepts/revision";
import { Suggestion } from "./concepts/suggestion";

export async function documentStatus(q: Query, document: string) {
  const [revisions, reviews, publication] = await Promise.all([
    q(Revision).list({ document }),
    q(Review).forDocument({ document }),
    q(Publication).get({ document }),
  ]);
  const indexOf = (revision: string) => revisions.findIndex((r) => r.id === revision);
  const latest = revisions.at(-1);
  const review = reviews.at(-1);
  const publishedAt = publication ? indexOf(publication.revision) : -1;
  // An approval covers later edits until it's published; after that, the next version needs a new review.
  const approved = review?.status === "approved" ? revisions[indexOf(review.revision)] : undefined;
  const approvalPublished = !!approved && indexOf(approved.id) <= publishedAt;
  return {
    revisions,
    /** The document's text as it is now. */
    latest,
    reviews,
    /** The most recent review, which is the one that counts. */
    review,
    publication,
    /** Where the published version comes in the history, or -1. */
    publishedAt,
    /** The version the latest review approved, if it approved one. */
    approved,
    /** The latest approval has already gone out, so the next version needs a new review. */
    approvalPublished,
    /** The author changed the approved version, and those changes would go out with the approval. */
    editedSinceApproval: !!approved && !approvalPublished && approved.id !== latest?.id,
    unpublished: !publication || publication.revision !== latest?.id,
    /** The reviewer is waiting for the author: they asked for changes, or are looking at an older version. */
    awaitingAuthor: !!review && (review.status === "changes_requested" || (review.status === "requested" && review.revision !== latest?.id)),
    /** The approval the published version went out under. */
    publishedUnder: reviews.filter((r) => r.status === "approved" && indexOf(r.revision) <= publishedAt).at(-1),
  };
}

/** Everything the document page shows. */
export async function documentPage(q: Query, document: string) {
  const doc = await q(Document).get({ document });
  if (!doc) return null;
  return { doc, suggestions: await q(Suggestion).forDocument({ document }), ...(await documentStatus(q, document)) };
}

/** The sidebar: every document, and whether it's published or has unpublished changes. */
export async function workspace(q: Query, actor: string) {
  const docs = await q(Document).all({});
  const list = await Promise.all(
    docs.map(async (d) => {
      const published = await q(Publication).get({ document: d.id });
      return { id: d.id, title: d.title, published: !!published, changed: !!published && published.body !== d.body };
    }),
  );
  return { documents: list, inbox: await q(Notification).inbox({ recipient: actor }) };
}
