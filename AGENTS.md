# Concept starter: apps built from concepts, on Postgres

This is a starter for apps defined by their **concepts** and **flows**, following Daniel Jackson's concept design (_The Essence of Software_, and Meng & Jackson's "What You See Is What It Does"). The example app is Drafts: people write documents, ask a co-worker to review them, take suggestions, publish, and get notified.

The tests, the UI's disabled-button messages, tooltips, help panel, tour, guides and changelog all come from the definitions. So: **change the definition, not the output.** If a tooltip, guide or error message is wrong, fix the concept, sync or flow it comes from.

## The model

- **Concept** (`src/concepts/*.ts`): one piece of behaviour with one purpose. It has:
  - `purpose` (one sentence, shown in tooltips), `details` (help panel), `audience`: `core`, `advanced`, or `internal` (a mechanism only the team needs, such as a sandbox; documented in `docs/concepts.md`, never shown in the app).
  - `migrations`: SQL for its own Postgres schema (named after the concept, lowercased). Append new migrations; never edit applied ones.
  - `actions`: each has `label` (button text), `doc` (what it does, in the user's words), `input` (Zod), `requires` (preconditions, each with the exact message users see), `subject`, `by: "system"` for actions only syncs may run, and `run(db, input, ctx)`, which writes SQL against the concept's own tables only. `run` can `throw refuse("message")` to decline.
  - `queries`: the only way anything outside the concept reads it.
  - `promises`: always true of its state. Either a database `constraint` name (preferred: the database enforces it) or `sql` returning the rows that break it.
  - `principle`: the smallest scenario showing the purpose delivered. It runs as a test, alone and inside the full app.
  - `ports`: outside services its actions call, such as `mailer`. The server and tests supply them (`src/ports.ts`).
- **Concepts are independent.** A concept file never imports another concept, never names one, and never touches another schema. Refer to other concepts' things by plain ids.
- **Wiring** (`src/wiring.ts`) is the only place concepts meet:
  - A **sync**: when action X ends with outcome `on` (`returned` by default), action Y follows. Its `mode` matters:
    - `"now"` (default): in the same transaction. If Y is refused, the whole step is undone and the user sees why. Use it when both concepts live in this database and Y is quick.
    - `"eventually"`: queued in the outbox and run by the worker after the step commits, retried with backoff. Use it for outside services and slow work. After the last retry the action is recorded as `failed`, and syncs with `on: "failed"` can react, such as recording that an email couldn't be sent. Readers can see the state in between, so give the concept a state that says so (like `archiving`).
    - Every sync has a stable `name`. Queued work refers to it, so don't rename a sync with work in flight.
    - `input` returns one input, an array (Y runs once per item), or `null` to skip.
  - A **rule**: a precondition that reads other concepts, such as "only the document's author can publish".
  - **App promises**: SQL across schemas returning rows that break a promise.
- **Views** (`src/views.ts`): facts that combine concepts, such as "the approval has already been published". Rules and the UI's page data both read them, so what's enforced and what's shown can't drift. When the review or publish policy changes, change it here.
- **Flow** (`src/flows/`): a task a person comes to do, across concepts. It's a domain test, a UI test, a screenshot guide and an in-app tour.
- **Changelog** (`src/changelog.ts`): one entry per change, naming every concept whose contract it touches.

### Requirement, rule, sync or promise?

| You want… | Use | Where |
| --- | --- | --- |
| To block an action using its own concept's state | a `requires` entry (plus a `constraint` if two requests could race past it) | the concept |
| To block an action using another concept's state | a `rule` | `src/wiring.ts` |
| Something to follow in the same transaction | a `sync`, mode `"now"` | `src/wiring.ts` |
| Something to follow later, retried, or to call an outside service | a `sync`, mode `"eventually"`, plus one `on: "failed"` if users must know when it gives up | `src/wiring.ts` |
| Something always true of one concept | a `promise`, ideally a database constraint | the concept |
| Something always true across concepts | an app promise (SQL) | `src/wiring.ts` |

Every requirement and rule `doc` is the exact message users see on a disabled button, and tests match it exactly.

## How the engine runs things

- **One user action is one serializable transaction**: the action, its `"now"` syncs (depth-first, in `wiring.ts` order), the action log, outbox rows for `"eventually"` syncs, and the promise checks. Serialization conflicts are retried. Anything refused rolls the whole step back.
- **Which message wins**: input parsing, then `requires` in order, then rules in `wiring.ts` order. Put `exists`-style requirements first; later ones may assume the thing exists.
- **Races**: `requires` are checked before the action, so two simultaneous requests can both pass. Back any requirement that must hold under concurrency with a database constraint and name it in the requirement's `constraint`; the engine turns that constraint error into the requirement's message. A constraint named by a promise means a bug, not a user mistake.
- **Syncs run as the person who acted**, and rules apply to them.
- **The worker** (`src/kernel/worker.ts`) takes outbox jobs with `for update skip locked`, so several workers can share it. A job's database changes and its "done" mark commit together, so a crash never repeats them. Outside calls can repeat: pass `ctx.idempotencyKey` to the outside service. Outbox statuses: `pending`, `done`, `failed` (gave up and recorded it), `dead` (needs a person; `npm run audit` lists these).
- **The action log** (`kernel.actions`): every action, with its `flow` (everything one request caused, including later work), `parent`, the `sync` that caused it, and its outcome. To debug, start from `GET /api/flows/:flow`.
- **Promises** are checked after every step for the concepts that changed. `npm run audit` checks them all against a live database.

## Where things live

- `src/kernel/`: the framework. `db.ts` (the `sql` tag and `Db`), `db-pglite.ts` (embedded Postgres for tests and dev), `db-pg.ts` (production), `engine.ts`, `worker.ts`, `migrate.ts`, `run.ts` (flows against the domain), `contract.ts` (the lock), `testing.ts`. Change it only when the model itself needs to grow.
- `src/concepts/`: one concept per file. Split a large one into a folder (`index.ts` plus an `actions/` folder) the same way.
- `src/wiring.ts`, `src/views.ts`, `src/changelog.ts`, `src/people.ts` (demo people; replace with real users), `src/ports.ts` (fake and dev services), `src/app.ts` (assembles it all).
- `src/flows/`: one file per flow, listed in `index.ts`, which also holds the `contexts` principles need inside the full app.
- `src/app.test.ts`: principles, every flow path, fault injection on every `"eventually"` sync, a race, the changelog check, and documentation checks. `src/rules.test.ts`: scenarios for rules no flow shows, and the check that every blocking message is shown somewhere. `e2e/flows.spec.ts`: flows through the UI.
- `src/server/`: `main.ts` (migrate, worker, API, Vite in dev), `api.ts`. `src/ui/`: React. `kit.tsx` has `Term`, `ActionForm` and `useApi`; `Help.tsx` the help panel and tour.
- `contract.lock.json`: written by `npm run lock`; never edit it by hand. `docs/`: generated; never edit it.

## How to make common changes

Before changing a concept, read the changelog entries that name it, so you don't undo a decision made on purpose.

- **Change how a concept behaves**: change its actions, requirements, queries or migrations (a new migration, not an edited one). Update its promises, principle and `details` to match. Add a changelog entry naming it, run `npm run lock`, then `npm run check`. If a flow breaks, it describes what users rely on: fix the code, or change the flow on purpose and say why.
- **Add an action**: `label`, `doc`, `subject`, `requires` with user-facing messages. Show it in the UI with `ActionForm`.
- **Connect two concepts**: a sync or rule in `wiring.ts`, never an import between concepts. That changes the contract of every concept named in its `when`, `then` or `on`, so the changelog entry names them.
- **Call an outside service**: declare a `ports` entry on the concept, put the interface next to it, add a fake to `src/ports.ts`, and call it from an action reached by an `"eventually"` sync. The fault-injection tests then check that every flow survives it failing.
- **Add a rule or requirement**: show it blocking someone with a `fails` step: in a flow if users meet it on the way through a task, in the principle if it's what makes the concept work, otherwise in `src/rules.test.ts`.
- **Add or change a flow**: `step(action, { as, say, input, save, remember, fails, expect })` and `choice(say, { option: [...] })`, as in the existing flows. Inputs, `remember` and `expect` read concepts through `q(Concept).query(...)` and may be async. `expect` runs after the outbox drains, so it can check `"eventually"` work.

## UI rules

- The UI performs actions only through `ActionForm`, and names concepts with `Term`.
- `ActionForm` asks the server (`/api/can`) whether the person may do this, and disables the button with the documented reason. Prefer showing a form and letting it explain, over hiding it behind conditions that repeat domain rules. When a form should be hidden, decide with a fact from `src/views.ts`.
- Page data comes from views through the API. Don't query concepts from components.
- After a visible change, run `npm run docs` and look at the screenshots in `docs/flows/`.

## Checks

- `npm run check`: types, then every test on embedded Postgres. `TEST_DATABASE_URL=postgres://… npm run check` runs them on a real server (each test file gets a fresh database).
- `npm run e2e`: every flow path through the UI, on its own server and throwaway database (port 5199).
- `npm run docs`: e2e (which takes screenshots), then the guides, `docs/concepts.md` and `docs/changelog.md`.
- `npm run lock`: records contracts after you've added a changelog entry.
- `npm run dev`: the app on http://localhost:3000, data in `.data/dev`. Delete that folder to start over.
- `npm run audit`: checks a live database's promises and dead jobs (`DATABASE_URL=…`).

## Before you finish

- `npm run check` passes, and `npm run e2e` if the UI or a flow changed.
- Every contract change has a changelog entry, and `npm run lock` has run.
- Every new rule or requirement is shown blocking someone; every requirement that must hold under concurrency has a constraint.
- Promises, principle, `details` and purpose still describe what the code does.
- Any flow you changed on purpose is mentioned in your summary, with why.
