import { defineApp } from "./kernel";
import { Document } from "./concepts/document";
import { Review } from "./concepts/review";
import { Suggestion } from "./concepts/suggestion";
import { Publication } from "./concepts/publication";
import { Revision } from "./concepts/revision";
import { Notification } from "./concepts/notification";
import { promises, rules, syncs } from "./wiring";
import { contexts, flows } from "./flows";
import { changelog } from "./changelog";
import { people } from "./people";

export { Document, Review, Suggestion, Publication, Revision, Notification };

export const app = defineApp({
  name: "Drafts",
  people,
  concepts: [Document, Review, Suggestion, Publication, Revision, Notification],
  syncs,
  rules,
  promises,
  flows,
  contexts,
  changelog,
});
