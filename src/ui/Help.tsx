/** The help panel and guided tours, generated from the concept and flow definitions. */
import { useEffect, useState } from "react";
import { app } from "../app";
import { connectionsOf, firstStep, isChoice, supersededBy, unfold, type Flow } from "../kernel";
import { changes, conceptNamed, personName, Term, useSession } from "./kit";

export function HelpPanel({
  focus,
  unseen,
  onStartTour,
  onClose,
}: {
  focus?: string;
  unseen: Set<string>;
  onStartTour(flow: Flow): void;
  onClose(): void;
}) {
  const [advanced, setAdvanced] = useState(app.concepts.find((c) => c.name === focus)?.audience === "advanced");
  useEffect(() => {
    if (focus) document.getElementById(`help-${focus}`)?.scrollIntoView({ block: "start" });
  }, [focus]);
  // Internal concepts are for the team: they're in docs/concepts.md, never in the app.
  const shown = app.concepts.filter((c) => c.audience === "core" || (advanced && c.audience === "advanced"));

  return (
    <aside className="help" aria-label="Help">
      <header>
        <h2>How {app.name} works</h2>
        <button className="link" onClick={onClose}>
          Close
        </button>
      </header>

      {changes.length > 0 && (
        <>
          <h3>What's changed</h3>
          {changes.map(({ change, key }) => (
            <section key={key} className="help-change" data-change={key}>
              <p>
                {change.concepts
                  .map(conceptNamed)
                  .filter((c) => c.audience !== "internal")
                  .map((c) => (
                    <Term key={c.name} concept={c} />
                  ))}{" "}
                <span className="muted">{change.date}</span>
                {change.kind === "breaking" && <span className="badge warn">works differently</span>}
                {unseen.has(key) && <span className="badge new">new</span>}
              </p>
              <p>{change.summary}</p>
              <p className="muted">Why: {change.why}</p>
            </section>
          ))}
        </>
      )}

      <h3>Guides</h3>
      {app.flows.map((flow) => (
        <section key={flow.id} className="help-flow">
          <h4>{flow.title}</h4>
          <p>{flow.goal}</p>
          <button onClick={() => onStartTour(flow)}>Take the tour</button>
        </section>
      ))}

      <h3>Ideas you'll meet</h3>
      {shown.map((c) => {
        const { syncs, rules } = connectionsOf(app, c);
        const userActions = Object.values(c.actions).filter((a) => a.by !== "system");
        const promises = c.promises;
        const history = app.changelog.filter((h) => h.concepts.includes(c.name));
        return (
          <section key={c.name} id={`help-${c.name}`} className={c.name === focus ? "help-concept focus" : "help-concept"}>
            <h4>
              {c.name} {c.audience === "advanced" && <span className="badge">advanced</span>}
            </h4>
            <p>
              <strong>{c.purpose}.</strong> {c.details}
            </p>
            {userActions.length > 0 && (
              <dl>
                {userActions.map((a) => (
                  <div key={a.id}>
                    <dt>{a.label}</dt>
                    <dd>{a.doc}</dd>
                  </div>
                ))}
              </dl>
            )}
            {advanced && history.length > 0 && (
              <details>
                <summary>History</summary>
                <ol className="history">
                  {history.map((h) => {
                    const by = supersededBy(app.changelog, h.version);
                    return (
                      <li key={h.version} value={h.version} data-superseded={by ? true : undefined}>
                        {by ? <s>{h.summary}</s> : h.summary} <span className="muted">({h.date})</span>
                        {by && <span className="muted"> No longer true: replaced by {by.version}.</span>}
                      </li>
                    );
                  })}
                </ol>
              </details>
            )}
            {advanced && (promises.length > 0 || syncs.length > 0 || rules.length > 0) && (
              <details>
                <summary>Rules and connections</summary>
                <ul>
                  {promises.map((p) => (
                    <li key={p.doc}>Always: {p.doc}</li>
                  ))}
                  {rules.map((r) => (
                    <li key={r.doc}>Rule: {r.doc}</li>
                  ))}
                  {syncs.map((s) => (
                    <li key={s.doc}>
                      {s.mode === "eventually" ? "Shortly afterwards" : "Automatically"}: {s.doc}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        );
      })}
      <label className="toggle">
        <input type="checkbox" checked={advanced} onChange={(e) => setAdvanced(e.target.checked)} /> Show advanced details
      </label>
    </aside>
  );
}

/** Where a tour is: its position in the unfolded steps, and the option taken at each choice so far. */
export interface TourState {
  flow: Flow;
  index: number;
  picks: { at: number; option: string }[];
}

export const startTour = (flow: Flow): TourState => ({ flow, index: 0, picks: [] });

const itemsOf = (t: TourState) => unfold(t.flow.steps, t.picks.map((p) => p.option));

/** Moves the tour on when the user does what it's showing. At a choice, the action they take picks the option. */
export function advanceTour(t: TourState, actionId: string): TourState {
  const item = itemsOf(t)[t.index];
  if (!item) return t;
  if (!isChoice(item)) return item.action.id === actionId ? { ...t, index: t.index + 1 } : t;
  const option = Object.keys(item.options).find((o) => firstStep(item.options[o])?.action.id === actionId);
  return option ? { ...t, index: t.index + 1, picks: [...t.picks, { at: t.index, option }] } : t;
}

export function Tour({ tour, onChange, onClose }: { tour: TourState; onChange(t: TourState): void; onClose(): void }) {
  const { actor, setActor, version } = useSession();
  const { flow, index } = tour;
  const items = itemsOf(tour);
  const item = items[index];
  // At a choice, every option's first step is highlighted, and whichever the user does picks the option.
  const targets = !item ? [] : isChoice(item) ? Object.values(item.options).flatMap((o) => firstStep(o) ?? []) : [item];
  const targetIds = targets.map((s) => s.action.id).join(" ");

  useEffect(() => {
    const els = targetIds
      .split(" ")
      .filter(Boolean)
      .flatMap((id) => document.querySelector(`[data-action-form="${id}"]`) ?? []);
    els.forEach((el) => el.classList.add("tour-focus"));
    els[0]?.scrollIntoView({ block: "center", behavior: "smooth" });
    return () => els.forEach((el) => el.classList.remove("tour-focus"));
  }, [targetIds, index, version, actor]);

  // Going back past a choice forgets the option taken there.
  const move = (to: number) => onChange({ ...tour, index: to, picks: tour.picks.filter((p) => p.at < to) });

  if (!item) {
    return (
      <div className="tour" role="dialog">
        <strong>That's it!</strong>
        <p>You've seen how to {flow.title.toLowerCase()}.</p>
        <button onClick={onClose}>Finish</button>
      </div>
    );
  }
  const people = [...new Set(targets.map((s) => s.as))];
  return (
    <div className="tour" role="dialog" aria-label={`Tour: ${flow.title}`}>
      <span className="muted">
        {flow.title} · step {index + 1}
        {!items.some(isChoice) && ` of ${items.length}`}
      </span>
      <p>
        <strong>{item.say}.</strong>
      </p>
      {isChoice(item) ? (
        <>
          <p className="muted">This can go more than one way. Do whichever fits, or pick one to see it:</p>
          <ul className="tour-options">
            {Object.entries(item.options).map(([name, option]) => {
              const first = firstStep(option)!;
              return (
                <li key={name} data-tour-option={name}>
                  <button className="link" onClick={() => onChange({ ...tour, picks: [...tour.picks, { at: index, option: name }] })}>
                    If {name}
                  </button>
                  : {personName(first.as)} uses <em>{first.action.label}</em>
                </li>
              );
            })}
          </ul>
        </>
      ) : item.fails ? (
        <p className="muted">This step shows a rule: “{item.fails}.”</p>
      ) : (
        <p className="muted">
          Use <em>{item.action.label}</em> as {personName(item.as)}. {item.action.doc}
        </p>
      )}
      {!isChoice(item) && item.expect && <p className="muted">Afterwards: {item.expect.doc}</p>}
      <div className="form-row">
        {people.length === 1 && actor !== people[0] && <button onClick={() => setActor(people[0])}>Switch to {personName(people[0])}</button>}
        {index > 0 && (
          <button className="link" onClick={() => move(index - 1)}>
            Back
          </button>
        )}
        {!isChoice(item) && (
          <button className="link" onClick={() => move(index + 1)}>
            {item.fails ? "Next" : "Skip"}
          </button>
        )}
        <button className="link" onClick={onClose}>
          End tour
        </button>
      </div>
    </div>
  );
}
