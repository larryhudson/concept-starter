/**
 * Runs every flow through the real UI. Steps find their form by action, never by wording, so renaming a
 * button doesn't break anything. Each way through a flow's choices is its own test. Each step is
 * screenshotted for the guides the first time a test reaches it. After each step the test runs the
 * outbox, so `expect` sees what "eventually" syncs did, as the domain tests do.
 */
import { expect, test, type APIRequestContext } from "@playwright/test";
import { app } from "../src/app";
import { paths, resolveInput, stepNumbers, type Query, type Refs } from "../src/kernel";

const captured = new Set<string>();

/** Reads concepts through the dev API, so flows resolve their inputs exactly as in domain tests. */
const queryVia = (request: APIRequestContext): Query =>
  ((concept: { name: string; queries: object }) =>
    Object.fromEntries(
      Object.keys(concept.queries).map((query) => [
        query,
        async (input: unknown) => (await (await request.post("/api/dev/query", { data: { concept: concept.name, query, input } })).json()).result,
      ]),
    )) as unknown as Query;

for (const flow of app.flows) {
  const numbers = stepNumbers(flow.steps);
  for (const path of paths(flow.steps)) {
    test(`${flow.title}${path.label ? ` (if ${path.label})` : ""}`, async ({ page, request }) => {
      await request.post("/api/dev/reset");
      await page.goto("/");
      const q = queryVia(request);
      const refs: Refs = {};

      for (const step of path.steps) {
        const n = numbers.get(step)!;
        await test.step(`${n}. ${step.say}`, async () => {
          await page.locator(`[data-actor="${step.as}"]`).click();
          const input = await resolveInput(step, refs, q);
          const subject = step.action.subject ? `[data-subject="${input[step.action.subject]}"]` : "";
          const form = page.locator(`[data-action-form="${step.action.id}"]${subject}`);
          await expect(form, `"${step.action.label}" should be on screen for ${step.as}`).toBeVisible();

          for (const [name, value] of Object.entries(input)) {
            const field = form.locator(`[data-field="${name}"]`);
            if ((await field.count()) === 0) continue; // the page supplies it, such as the open document
            if ((await field.evaluate((el) => el.tagName)) === "SELECT") await field.selectOption(String(value));
            else await field.fill(String(value));
          }

          const button = form.locator(`[data-action="${step.action.id}"]`);
          // Wait until the server has said whether this input is allowed.
          await expect(button).toHaveAttribute("data-checked", "true");
          await form.scrollIntoViewIfNeeded();
          await form.evaluate((el) => el.classList.add("tour-focus"));
          if (!captured.has(`${flow.id}/${n}`)) {
            captured.add(`${flow.id}/${n}`);
            await page.screenshot({ path: `docs/flows/${flow.id}/${n}.png` });
          }
          await form.evaluate((el) => el.classList.remove("tour-focus"));

          if (step.fails) {
            await expect(button).toBeDisabled();
            await expect(form.locator("[data-reason]")).toHaveText(step.fails);
            return;
          }
          const [response] = await Promise.all([page.waitForResponse("**/api/perform"), button.click()]);
          const out = await response.json();
          expect(out.error).toBeUndefined();
          await request.post("/api/dev/drain");
          if (step.save) refs[step.save] = out.output;
          if (step.remember) Object.assign(refs, await step.remember(q, refs));
          if (step.expect) expect(await step.expect.holds(q, refs), step.expect.doc).toBe(true);
        });
      }
    });
  }
}
