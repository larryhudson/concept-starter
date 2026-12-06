# Concept starter

A starter for apps built from Daniel Jackson's **concepts** and **synchronizations**, on Postgres. The example app, Drafts, lets people write documents, get them reviewed, take suggestions, publish, and get notified.

```sh
npm install
npm run dev      # http://localhost:3000, embedded Postgres in .data/dev
npm run check    # types and tests
npm run e2e      # every flow through the UI
npm run docs     # guides with screenshots, concepts and changelog in docs/
```

## What it gives you

- **Concepts** own their own Postgres schema, migrations, actions, queries and promises, and never import each other.
- **Syncs** connect them, either **now** (same transaction, all or nothing) or **eventually** (an outbox, a worker, retries with backoff, and a `failed` outcome that other syncs can react to).
- **Every action is logged** with the request it came from and the sync that caused it.
- **Flows** are executable user tasks. Each one runs as a domain test, a UI test, a screenshot guide and an in-app tour.
- **Rule messages are the UI**: a disabled button always says why, in the words the rule was written with.
- **A changelog with a contract lock**: changing what a concept promises fails the tests until you write down what changed and why.
- **Fault injection**: every flow is re-run with each outside service failing for a while and failing for good.

## Production

Set `DATABASE_URL` and run `npm run build && npm start`. The worker runs in the same process; to run it separately, set `WORKER=off` on the web process and start another process that calls `startWorker`. Run `npm run audit` on a schedule. Before going live, replace the `x-actor` header in `src/server/api.ts` with real sessions, and the console mailer in `src/server/main.ts` with a real provider.

Read [AGENTS.md](AGENTS.md) for how the model works and how to change it.
