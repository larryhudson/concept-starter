/**
 * The app's design journal. Add an entry whenever a concept's contract changes (the test and
 * `npm run lock` say when), naming every concept it touches. Never edit or delete old entries:
 * list the ones a change makes untrue in `supersedes`, and restate anything from them that still holds.
 */
import type { Change } from "./kernel";

export const changelog: Change[] = [
  {
    version: 1,
    date: "2026-12-05",
    kind: "added",
    concepts: ["Document", "Review", "Suggestion", "Publication", "Revision"],
    summary: "Write documents, get a co-worker's review, take suggestions, and publish.",
    why: "First version, ported from the in-memory Drafts prototype.",
  },
  {
    version: 2,
    date: "2026-12-05",
    kind: "changed",
    concepts: ["Notification", "Review"],
    summary: "You're emailed when someone asks you for a review, and when your reviewer approves or asks for changes. Your inbox shows them too.",
    why: "People missed review requests. Email goes through the outbox, so a slow or failing mail server never blocks a review.",
  },
];
