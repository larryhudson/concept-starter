/**
 * Writes the guide from the app's definitions: one page per flow (with the screenshots the UI tests took,
 * and what happens behind the scenes at each step), one page for the concepts, and the changelog.
 * Run `npm run docs`, which runs the UI tests first.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { app } from "../src/app";
import { connectionsOf, isChoice, paths, runPath, stepNumbers, supersededBy, type Concept, type Flow, type Item, type Logged, type Step } from "../src/kernel";
import { pgliteDb } from "../src/kernel/db-pglite";
import { migrate } from "../src/kernel/migrate";
import { fakeMailer } from "../src/ports";

const person = (id: string) => `${app.people[id].name} (${app.people[id].role})`;
const label = (id: string) => {
  const [c, a] = id.split(".");
  const concept = app.concepts.find((x) => x.name === c)!;
  return { concept, label: concept.actions[a].label as string };
};

// Run every path once to learn what each step sets off, straight away and shortly afterwards.
const db = await pgliteDb();
await migrate(app, db);
const behind = new Map<Step, { now: Logged[]; later: Logged[] }>();
for (const flow of app.flows) {
  for (const p of paths(flow.steps)) {
    const { problem, trace } = await runPath(app, db, flow, p.steps, { ports: { mailer: fakeMailer() } });
    if (problem) throw new Error(problem);
    for (const t of trace) if (!behind.has(t.step)) behind.set(t.step, { now: t.now.slice(1), later: t.later });
  }
}
await db.close();

/** Follow-on actions users would recognise: internal concepts stay out of the guide. */
const describe = (log: Logged[]) =>
  log
    .filter((l) => label(l.action).concept.audience !== "internal")
    .map((l) => `${label(l.action).label.toLowerCase()} (${label(l.action).concept.name}${l.outcome === "returned" ? "" : `, ${l.outcome}`})`);

function flowPage(flow: Flow) {
  const lines = [`# ${flow.title}`, "", flow.goal, ""];
  const numbers = stepNumbers(flow.steps);
  const write = (items: Item[], depth: number, prefix: string) =>
    items.forEach((s, i) => {
      const h = "#".repeat(Math.min(depth, 6));
      if (isChoice(s)) {
        lines.push(`${h} ${prefix}${i + 1}. ${s.say}`, "", "From here it goes one of these ways:", "");
        Object.entries(s.options).forEach(([name, option], o) => {
          lines.push(`${"#".repeat(Math.min(depth + 1, 6))} If ${name}`, "");
          write(option, depth + 2, `${prefix}${i + 1}${"abcdefghij"[o]}.`);
        });
        return;
      }
      const n = numbers.get(s)!;
      lines.push(`${h} ${n}. ${s.say}`, "");
      lines.push(
        s.fails
          ? `**${person(s.as)}** tries **${s.action.label}**, which isn't allowed yet: _${s.fails}._`
          : `**${person(s.as)}** uses **${s.action.label}**. ${s.action.doc}`,
        "",
      );
      const b = behind.get(s);
      if (b && describe(b.now).length) lines.push(`At the same time: ${describe(b.now).join(", ")}.`, "");
      if (b && describe(b.later).length) lines.push(`Shortly afterwards: ${describe(b.later).join(", ")}.`, "");
      if (s.expect) lines.push(`Afterwards: ${s.expect.doc}`, "");
      if (existsSync(`docs/flows/${flow.id}/${n}.png`)) lines.push(`![${s.say}](${flow.id}/${n}.png)`, "");
    });
  write(flow.steps, 2, "");
  return lines.join("\n");
}

function conceptSection(c: Concept) {
  const { syncs, rules } = connectionsOf(app, c);
  const lines = [`## ${c.name}${c.audience === "core" ? "" : ` (${c.audience})`}`, "", `**${c.purpose}.** ${c.details ?? ""}`, ""];
  const actions = Object.values(c.actions) as Concept["actions"][string][];
  const users = actions.filter((a: any) => a.by !== "system");
  if (users.length) lines.push("What you can do:", "", ...users.map((a: any) => `- **${a.label}**: ${a.doc}`), "");
  if (c.audience === "internal" && actions.length) lines.push("Actions:", "", ...actions.map((a: any) => `- **${a.label}**: ${a.doc}`), "");
  const reasons = [...users.flatMap((a: any) => (a.requires ?? []).map((r: any) => r.doc)), ...rules.map((r) => r.doc)];
  if (c.promises.length) lines.push("Always true:", "", ...c.promises.map((p) => `- ${p.doc}`), "");
  if (reasons.length) lines.push("Rules:", "", ...[...new Set(reasons)].map((d) => `- ${d}`), "");
  if (syncs.length) {
    lines.push("Happens automatically:", "", ...syncs.map((s) => `- ${s.doc}${s.mode === "eventually" ? " _(shortly afterwards, retried if it fails)_" : ""}`), "");
  }
  if (c.ports.length) lines.push(`Outside services: ${c.ports.join(", ")}.`, "");
  if (c.principle) lines.push(`In short: ${c.principle.goal}`, "", ...c.principle.steps.map((s, i) => `${i + 1}. ${(s as Step).say}`), "");
  return lines.join("\n");
}

mkdirSync("docs/flows", { recursive: true });
for (const flow of app.flows) writeFileSync(`docs/flows/${flow.id}.md`, flowPage(flow));

const byAudience = (a: Concept["audience"]) => app.concepts.filter((c) => c.audience === a).map(conceptSection);
const internal = byAudience("internal");
writeFileSync(
  "docs/concepts.md",
  [
    `# The ideas behind ${app.name}`,
    "",
    "Always true, whatever anyone does:",
    "",
    ...app.promises.map((p) => `- ${p.doc}`),
    "",
    ...byAudience("core"),
    "# Advanced",
    "",
    ...byAudience("advanced"),
    ...(internal.length ? ["# Internal mechanisms", "", "For the team: these never appear in the app.", "", ...internal] : []),
  ].join("\n"),
);

writeFileSync(
  "docs/changelog.md",
  [
    `# What's changed in ${app.name}`,
    "",
    ...[...app.changelog].reverse().flatMap((h) => {
      const by = supersededBy(app.changelog, h.version);
      return [
        `## ${h.version}${h.kind === "breaking" ? ": works differently" : ""} (${h.date}): ${h.concepts.join(", ")}`,
        "",
        by ? `~~${h.summary}~~ _No longer true: replaced by ${by.version}._` : h.summary,
        "",
        `_Why:_ ${h.why}`,
        "",
      ];
    }),
  ].join("\n"),
);

writeFileSync(
  "docs/README.md",
  [
    `# ${app.name} guide`,
    "",
    "Generated from the app's definitions by `npm run docs`. Don't edit these files; edit the concepts and flows in `src/`.",
    "",
    "## Guides",
    "",
    ...app.flows.map((f) => `- [${f.title}](flows/${f.id}.md)`),
    "",
    "## [The ideas behind it](concepts.md)",
    "",
    "## [What's changed](changelog.md)",
    "",
  ].join("\n"),
);
console.log(`Wrote docs for ${app.concepts.length} concepts and ${app.flows.length} flows`);
