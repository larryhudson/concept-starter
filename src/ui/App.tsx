import { useRef, useState } from "react";
import { app, Document, Notification, Publication, Review, Revision, Suggestion } from "../app";
import type { Action } from "../kernel";
import type { documentPage, workspace } from "../views";
import { ActionForm, call, changes, personName, SessionContext, Term, useApi, useSession, type Result, type Session } from "./kit";
import { advanceTour, HelpPanel, startTour, Tour, type TourState } from "./Help";

type Workspace = Awaited<ReturnType<typeof workspace>>;
type Page = NonNullable<Awaited<ReturnType<typeof documentPage>>>;

export function App() {
  const [actor, setActor] = useState("ana");
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [help, setHelp] = useState<{ focus?: string; unseen: Set<string> } | null>(null);
  const [tour, setTour] = useState<TourState | null>(null);
  // Changes this browser hasn't seen yet. Opening help marks them seen.
  const [seen, setSeen] = useState<string[]>(() => JSON.parse(localStorage.getItem("drafts.seenChanges") ?? "[]"));
  const unseen = new Set(changes.map((c) => c.key).filter((k) => !seen.includes(k)));
  const tourRef = useRef(tour);
  tourRef.current = tour;

  async function perform(action: Action, input: unknown): Promise<Result> {
    const out = await call<Result>(actor, "/perform", { action: action.id, input });
    if (!out.ok) return out;
    setVersion((v) => v + 1);
    if (action.id === Document.actions.create.id) setSelected(out.output as string);
    // A tour moves on when the user does the step it is showing.
    const t = tourRef.current;
    if (t) setTour(advanceTour(t, action.id));
    return out;
  }

  function openHelp(next: { focus?: string }) {
    // The panel keeps showing what was new when it opened; after that, those changes count as seen.
    setHelp({ ...next, unseen });
    const all = changes.map((c) => c.key);
    localStorage.setItem("drafts.seenChanges", JSON.stringify(all));
    setSeen(all);
  }

  const session: Session = { actor, setActor, perform, openHelp: (focus) => openHelp({ focus }), version };

  return (
    <SessionContext.Provider value={session}>
      <div className="shell">
        <header className="top">
          <h1>{app.name}</h1>
          <nav className="actors" aria-label="Acting as">
            <span className="muted">Acting as</span>
            {Object.entries(app.people).map(([id, p]) => (
              <button key={id} data-actor={id} aria-pressed={actor === id} onClick={() => setActor(id)}>
                {p.name} <span className="muted">{p.role}</span>
              </button>
            ))}
          </nav>
          <button data-help onClick={() => (help ? setHelp(null) : openHelp({}))}>
            {help ? "Close help" : "Help"}
            {!help && unseen.size > 0 && <span className="badge new">{unseen.size} changed</span>}
          </button>
        </header>

        <Sidebar selected={selected} onSelect={setSelected} />

        <main className="main">{selected ? <DocumentPage id={selected} /> : <Welcome onTour={() => setTour(startTour(app.flows[0]))} />}</main>

        {help && <HelpPanel focus={help.focus} unseen={help.unseen} onClose={() => setHelp(null)} onStartTour={(flow) => (setHelp(null), setTour(startTour(flow)))} />}
        {tour && <Tour tour={tour} onChange={setTour} onClose={() => setTour(null)} />}
      </div>
    </SessionContext.Provider>
  );
}

function Sidebar({ selected, onSelect }: { selected: string | null; onSelect(id: string): void }) {
  const ws = useApi<Workspace>("/workspace");
  return (
    <aside className="sidebar">
      <h2>
        <Term concept={Document}>Documents</Term>
      </h2>
      <ul className="doc-list">
        {ws?.documents.map((d) => (
          <li key={d.id}>
            <button className={d.id === selected ? "link current" : "link"} data-document-link={d.id} onClick={() => onSelect(d.id)}>
              {d.title}
            </button>
            {d.published && <span className="badge ok">published</span>}
            {d.changed && <span className="badge">changes</span>}
          </li>
        ))}
        {ws?.documents.length === 0 && <li className="muted">No documents yet.</li>}
      </ul>
      <ActionForm
        action={Document.actions.create}
        fields={[
          { name: "title", label: "Title" },
          { name: "body", label: "Text", kind: "textarea" },
        ]}
      />
      <h2 className="inbox-heading">
        <Term concept={Notification}>Inbox</Term>
      </h2>
      <ul className="inbox" data-inbox>
        {ws?.inbox.map((n) => (
          <li key={n.id} data-notification={n.status}>
            {n.message}
            {n.status === "failed" && <span className="badge warn">couldn't be emailed</span>}
          </li>
        ))}
        {ws?.inbox.length === 0 && <li className="muted">Nothing yet.</li>}
      </ul>
    </aside>
  );
}

function Welcome({ onTour }: { onTour(): void }) {
  return (
    <div className="welcome">
      <h2>Welcome to {app.name}</h2>
      <p>
        Write <Term concept={Document}>documents</Term>, get a co-worker's <Term concept={Review}>review</Term>, and{" "}
        <Term concept={Publication}>publish</Term> them when they're ready.
      </p>
      <button onClick={onTour}>Show me how</button>
    </div>
  );
}

function DocumentPage({ id }: { id: string }) {
  const { actor } = useSession();
  const page = useApi<Page>(`/documents/${id}`);
  if (!page) return null;
  const { doc, suggestions, revisions, latest, reviews, review, publication, publishedAt, approved, approvalPublished, editedSinceApproval, unpublished, awaitingAuthor, publishedUnder } =
    page;
  const reviewers = Object.entries(app.people)
    .filter(([p]) => p !== doc.author)
    .map(([value, p]) => ({ value, label: p.name }));

  return (
    <article className="doc">
      <header>
        <h2>{doc.title}</h2>
        <p className="muted">by {personName(doc.author)}</p>
      </header>

      {publication && (
        <section className="panel published" data-published>
          <h3>
            <Term concept={Publication}>Published version</Term>{" "}
            <span className="muted">
              by {personName(publication.by)}, {new Date(publication.at).toLocaleString()}
            </span>
          </h3>
          <p className="body">{publication.body}</p>
          {publishedUnder && publishedUnder.revision !== publication.revision && (
            <p className="muted" data-unreviewed-changes>
              Includes changes made after {personName(publishedUnder.reviewer)} approved it.
            </p>
          )}
        </section>
      )}

      {publication && (
        <h3 className="draft-heading">
          {unpublished ? (
            <>
              Next version <span className="badge">not published yet</span>
            </>
          ) : (
            <span className="muted">No changes since it was published.</span>
          )}
        </h3>
      )}

      {actor === doc.author ? (
        <ActionForm key={doc.body} action={Document.actions.edit} fixed={{ document: id }} fields={[{ name: "body", label: "Text", kind: "textarea", initial: doc.body }]} />
      ) : (
        <p className="body">{doc.body}</p>
      )}

      <section className="panel">
        <h3>
          <Term concept={Review} />
        </h3>
        {review && (
          <p data-review-status={review.status}>
            {personName(review.reviewer)}{" "}
            {review.status === "requested"
              ? review.revision === latest?.id
                ? "is reviewing this version"
                : "is reviewing an earlier version"
              : review.status === "changes_requested"
                ? "asked for changes"
                : approvalPublished
                  ? "approved the published version"
                  : editedSinceApproval
                    ? "approved an earlier version. Changes since then:"
                    : "approved this version"}
            {review.status === "changes_requested" && review.note && <>: “{review.note}”</>}
          </p>
        )}
        {editedSinceApproval && approved && (
          <p className="body changes" data-changes-since-approval>
            {wordDiff(approved.body, doc.body).map(([kind, text], i) =>
              kind === "same" ? <span key={i}>{text}</span> : kind === "del" ? <del key={i}>{text}</del> : <ins key={i}>{text}</ins>,
            )}
          </p>
        )}
        {(!review || approvalPublished || editedSinceApproval) && unpublished && latest && (
          <ActionForm action={Review.actions.request} fixed={{ document: id, revision: latest.id }} fields={[{ name: "reviewer", label: "Reviewer", kind: "select", options: reviewers }]} />
        )}
        {review?.status === "requested" && (
          <>
            <ActionForm action={Review.actions.approve} fixed={{ review: review.id }} />
            <ActionForm action={Review.actions.requestChanges} fixed={{ review: review.id }} fields={[{ name: "note", label: "What needs to change?" }]} />
          </>
        )}
        {review && awaitingAuthor && latest && <ActionForm action={Review.actions.resubmit} fixed={{ review: review.id, revision: latest.id }} />}
      </section>

      <section className="panel">
        <h3>
          <Term concept={Suggestion}>Suggestions</Term>
        </h3>
        <ul className="suggestions">
          {suggestions.map((s) => (
            <li key={s.id} data-suggestion={s.id}>
              <span>
                <del>{s.find}</del> → <ins>{s.replace}</ins> <span className="muted">from {personName(s.author)}</span>
              </span>
              {s.status === "open" ? (
                <span className="form-row">
                  <ActionForm action={Suggestion.actions.accept} fixed={{ suggestion: s.id }} />
                  <ActionForm action={Suggestion.actions.reject} fixed={{ suggestion: s.id }} />
                </span>
              ) : (
                <span className="badge">{s.status}</span>
              )}
            </li>
          ))}
        </ul>
        {actor !== doc.author && (
          <ActionForm
            action={Suggestion.actions.propose}
            fixed={{ document: id }}
            fields={[
              { name: "find", label: "Passage" },
              { name: "replace", label: "Replace with" },
            ]}
          />
        )}
      </section>

      {unpublished && latest && (
        <section className="panel">
          <h3>
            <Term concept={Publication} />
          </h3>
          {publication && <p className="muted">Publishing replaces the published version with the text above.</p>}
          <ActionForm action={Publication.actions.publish} fixed={{ document: id, revision: latest.id, body: doc.body }} />
        </section>
      )}

      <details className="panel">
        <summary>
          <Term concept={Revision}>History</Term> ({revisions.length})
        </summary>
        <ol>
          {revisions.map((r, i) => (
            <li key={r.id}>
              <span className="muted">{personName(r.by)}:</span> {r.body}
              {i === publishedAt && <span className="badge ok">published</span>}
              {reviews.some((x) => x.status === "approved" && x.revision === r.id) && <span className="badge">approved</span>}
            </li>
          ))}
        </ol>
      </details>
    </article>
  );
}

/** Which words were removed and added between two texts, for showing what changed since an approval. */
function wordDiff(before: string, after: string): ["same" | "del" | "ins", string][] {
  const a = before.split(/(\s+)/);
  const b = after.split(/(\s+)/);
  const lcs = a.map(() => b.map(() => 0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? 1 + (lcs[i + 1]?.[j + 1] ?? 0) : Math.max(lcs[i + 1]?.[j] ?? 0, lcs[i][j + 1] ?? 0);
  const out: ["same" | "del" | "ins", string][] = [];
  const push = (kind: "same" | "del" | "ins", text: string) => (out.at(-1)?.[0] === kind ? (out[out.length - 1][1] += text) : out.push([kind, text]));
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) push("same", a[i++]), j++;
    else if ((lcs[i + 1]?.[j] ?? 0) >= (lcs[i][j + 1] ?? 0)) push("del", a[i++]);
    else push("ins", b[j++]);
  }
  while (i < a.length) push("del", a[i++]);
  while (j < b.length) push("ins", b[j++]);
  return out;
}
