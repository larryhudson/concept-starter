/**
 * UI pieces that belong to the concept model. Use these instead of plain buttons and words, so every
 * action explains itself and every concept can be looked up where it appears.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { app } from "../app";
import { supersededBy, type Action, type Concept } from "../kernel";
export { personName } from "../people";

export type Result = { ok: true; output: unknown; flow: string } | { ok: false; error: string };

export interface Session {
  actor: string;
  setActor(actor: string): void;
  perform(action: Action, input: unknown): Promise<Result>;
  openHelp(concept?: string): void;
  /** Goes up after every action, so forms check again whether they're allowed. */
  version: number;
}

export const SessionContext = createContext<Session>(null!);
export const useSession = () => useContext(SessionContext);

/** Calls the API as the current person. */
export async function call<T = any>(actor: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-actor": actor },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json();
}

/** Loads data from the API, again whenever the person or anything in the app changes. */
export function useApi<T>(path: string | null): T | null {
  const { actor, version } = useSession();
  const [data, setData] = useState<{ key: string; value: T } | null>(null);
  const key = `${actor} ${version} ${path}`;
  useEffect(() => {
    if (!path) return;
    let live = true;
    call<T>(actor, path).then((value) => live && setData({ key, value }));
    return () => {
      live = false;
    };
  }, [key]);
  return path && data ? data.value : null;
}

/** Every user-visible change that's still true, newest first. "added" entries are only in the docs. */
export const changes = app.changelog
  .filter((c) => c.kind !== "added" && !supersededBy(app.changelog, c.version))
  .map((change) => ({ change, key: `${change.version}` }))
  .reverse();

export const conceptNamed = (name: string) => app.concepts.find((c) => c.name === name)!;

/** A concept's name where it appears in the UI: dotted underline, purpose on hover, full help on click. */
export function Term({ concept, children }: { concept: Concept; children?: ReactNode }) {
  const { openHelp } = useSession();
  return (
    <span className="term" tabIndex={0} data-concept={concept.name} onClick={() => openHelp(concept.name)}>
      {children ?? concept.name}
      <span className="term-tip" role="tooltip">
        <strong>{concept.name}</strong>
        {concept.audience === "advanced" && <span className="badge">advanced</span>}
        <span>{concept.purpose}.</span>
        <span className="muted">Click to learn more</span>
      </span>
    </span>
  );
}

export interface Field {
  name: string;
  label: string;
  kind?: "text" | "textarea" | "select";
  options?: { value: string; label: string }[];
  initial?: string;
}

/**
 * The only way the UI performs an action. It labels the button from the action, asks the server whether
 * the person may do it (the action's requirements and the app's rules), disables the button with the
 * documented reason if not, and marks itself so tours and UI tests find it by action, not by wording.
 */
export function ActionForm({ action, fixed = {}, fields = [] }: { action: Action; fixed?: Record<string, unknown>; fields?: Field[] }) {
  const { actor, perform, version } = useSession();
  const initial = () => Object.fromEntries(fields.map((f) => [f.name, f.initial ?? ""]));
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [error, setError] = useState<string | null>(null);
  const input: Record<string, unknown> = { ...values, ...fixed };
  const key = `${actor} ${version} ${JSON.stringify(input)}`;
  const [verdict, setVerdict] = useState<{ key: string; reason: string | null } | null>(null);

  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      const [reason] = await call<(string | null)[]>(actor, "/can", [{ action: action.id, input }]);
      if (live) setVerdict({ key, reason });
    }, 80);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key]);
  // Until the server has answered for this input, the button waits.
  const checked = verdict?.key === key;
  const reason = checked ? verdict.reason : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const out = await perform(action, input);
    setError(out.ok ? null : out.error);
    if (out.ok) setValues(initial());
  }

  return (
    <form className="action-form" data-action-form={action.id} data-subject={action.subject ? String(input[action.subject]) : undefined} onSubmit={submit}>
      {fields.map((f) => {
        const props = {
          "data-field": f.name,
          value: values[f.name],
          onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setValues({ ...values, [f.name]: e.target.value }),
        };
        return (
          <label key={f.name}>
            <span>{f.label}</span>
            {f.kind === "textarea" ? (
              <textarea rows={4} {...props} />
            ) : f.kind === "select" ? (
              <select {...props}>
                <option value="">Choose…</option>
                {f.options?.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : (
              <input {...props} />
            )}
          </label>
        );
      })}
      <div className="form-row">
        <button type="submit" data-action={action.id} data-checked={checked || undefined} disabled={!checked || !!reason} title={action.doc}>
          {action.label}
        </button>
        {(reason || error) && (
          <span className="reason" data-reason>
            {reason ?? error}
          </span>
        )}
      </div>
    </form>
  );
}
