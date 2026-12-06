/**
 * The HTTP API. It's thin on purpose: every change goes through `perform`, every "why can't I" through
 * `can`, and every page's data comes from views.ts.
 */
import { Hono } from "hono";
import { app } from "../app";
import { can, drain, findAction, perform, queryOf, reset, sql, type Db, type RunOptions } from "../kernel";
import { documentPage, workspace } from "../views";

export function api(db: Db, opts: { ports: RunOptions["ports"]; dev: boolean }) {
  const q = queryOf(app, db);

  /**
   * Who is acting. There's no sign-in yet: the dev UI picks a person and sends it in a header. Replace this
   * with your session lookup (and a Session concept) before going live; everything else stays the same.
   */
  const actorOf = (header: string | undefined) => {
    if (!header || !(header in app.people)) throw new Error(`Nobody called ${header} works here`);
    return header;
  };

  const http = new Hono()
    .basePath("/api")
    .onError((e, c) => c.json({ ok: false, error: e.message }, 400))
    .get("/workspace", async (c) => c.json(await workspace(q, actorOf(c.req.header("x-actor")))))
    .get("/documents/:id", async (c) => {
      const page = await documentPage(q, c.req.param("id"));
      return page ? c.json(page) : c.json({ ok: false, error: "That document doesn't exist" }, 404);
    })
    // Why each of several actions can't be done right now, or null. The UI disables buttons with these reasons.
    .post("/can", async (c) => {
      const actor = actorOf(c.req.header("x-actor"));
      const checks: { action: string; input: unknown }[] = await c.req.json();
      const reasons = [];
      for (const { action, input } of checks) {
        const a = findAction(app, action);
        reasons.push(a ? await can(app, db, a, input, actor) : `There's no action called ${action}`);
      }
      return c.json(reasons);
    })
    .post("/perform", async (c) => {
      const actor = actorOf(c.req.header("x-actor"));
      const { action: id, input } = await c.req.json();
      const action = findAction(app, id);
      if (!action) return c.json({ ok: false, error: `There's no action called ${id}` }, 400);
      return c.json(await perform(app, db, action, input, actor, { ports: opts.ports }));
    })
    // Everything one request caused, in order, with the sync behind each step: the first thing to read when debugging.
    .get("/flows/:flow", async (c) =>
      c.json(await db.all(sql`select id, parent, sync, action, actor, input, output, outcome, error, at from kernel.actions where flow = ${c.req.param("flow")} order by seq`)),
    );

  if (opts.dev) {
    http
      .post("/dev/reset", async (c) => {
        await reset(app, db);
        return c.json({ ok: true });
      })
      // Run the outbox now instead of waiting for the worker, so UI tests can check what "eventually" syncs did.
      .post("/dev/drain", async (c) => c.json(await drain(app, db, { ports: opts.ports })))
      // Read a concept through one of its queries, so UI tests can resolve flow inputs the same way domain tests do.
      .post("/dev/query", async (c) => {
        const { concept, query, input } = await c.req.json();
        const target = app.concepts.find((x) => x.name === concept);
        if (!target || !(query in target.queries)) return c.json({ ok: false, error: `No query ${concept}.${query}` }, 400);
        return c.json({ result: (await (q(target) as any)[query](input)) ?? null });
      });
  }
  return http;
}

