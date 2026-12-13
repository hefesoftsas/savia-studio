import { randomUUID } from "node:crypto";
import { assertFixtureOrigin } from "./save-recovery.mjs";

const root = "/v1/savia-request/api/flows";

// Never pass through a write to an existing flow or to another tenant.
export function fixtureWrite(url, method, body, id) {
  const { pathname, search } = new URL(url);
  if (search !== "?tenant=tenant%3A18") return false;
  if (id && pathname === root + "/" + id && method === "DELETE") return true;
  if (
    method !== "PUT" ||
    !/^request-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      body?.id,
    ) ||
    pathname !== root + "/" + body.id
  )
    return false;
  return id ? body.id === id : body.name === "Nuevo flow";
}

async function saveFrame(button) {
  await button.evaluate((element) => {
    window.__requestSaveFrame = null;
    element.addEventListener(
      "click",
      () => {
        const start = performance.now();
        window.__requestConfirmedMs = null;
        // Timestamp the actual status frame independently of Playwright polling.
        const observe = () => {
          if (
            document
              .querySelector('[role="alert"]')
              ?.textContent.includes("Fixture rejection")
          )
            return;
          if (
            [...document.querySelectorAll('[role="status"]')].some(
              (node) =>
                node.textContent.trim() === "Cambios guardados." &&
                node.getClientRects().length,
            )
          ) {
            window.__requestConfirmedMs = performance.now() - start;
          } else if (performance.now() - start < 60000)
            requestAnimationFrame(observe);
        };
        requestAnimationFrame(observe);
        const inspect = () => {
          if (!element.disabled) return requestAnimationFrame(inspect);
          requestAnimationFrame(() => {
            window.__requestSaveFrame = {
              ms: performance.now() - start,
              saving: element.textContent.includes("Guardando"),
              executing: [...document.querySelectorAll("button")].some((b) =>
                b.textContent.includes("Ejecutando…"),
              ),
            };
          });
        };
        requestAnimationFrame(inspect);
      },
      { capture: true, once: true },
    );
  });
  await button.click();
  await button.page().waitForFunction(() => window.__requestSaveFrame !== null);
  return button.page().evaluate(() => window.__requestSaveFrame);
}

export async function verifyRequestSave(page, base, mark) {
  assertFixtureOrigin(base);
  const name = "Performance probe " + randomUUID();
  let id,
    attempts = 0,
    accepted = 0,
    deleted = false;
  const field = page.getByRole("textbox", {
    name: "Nombre del flow",
    exact: true,
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.route(
    /\/v1\/savia-request\/api\/flows(?:[/?]|$)/,
    async (route) => {
      const request = route.request(),
        url = new URL(request.url()),
        method = request.method();
      if (url.origin !== base) return route.abort();
      if (method === "GET") {
        // Only the empty-state entry is synthetic. Creation, retry, reload
        // and deletion all use the fixture's authenticated worker.
        if (
          !id &&
          url.pathname === root &&
          url.searchParams.get("tenant") === "tenant:18"
        )
          return route.fulfill({ json: [] });
        return route.continue();
      }
      const body = method === "PUT" ? request.postDataJSON() : null;
      if (!fixtureWrite(url, method, body, id)) return route.abort();
      if (!id) id = body.id;
      else if (method === "PUT") {
        if (body.name !== name || ++attempts > 2) return route.abort();
        if (attempts === 1) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          return route.fulfill({
            status: 422,
            json: {
              error: { code: "INVALID_INPUT", message: "Fixture rejection" },
            },
          });
        }
      }
      return route.continue();
    },
  );
  page.on("response", (response) => {
    if (
      !id ||
      !response.ok() ||
      new URL(response.url()).pathname !== root + "/" + id
    )
      return;
    if (response.request().method() === "PUT") accepted++;
    if (response.request().method() === "DELETE") deleted = true;
  });
  mark("create");
  await page.goto(base + "/?request-save-fixture=1#/savia-request?tenantId=18");
  await button("Crear flow").click();
  let result;
  try {
    await field.waitFor();
    if (!id || (await field.inputValue()) !== "Nuevo flow")
      throw new Error("Unexpected fixture");
    mark("reject");
    await field.fill(name);
    const rejected = await saveFrame(button("Guardar"));
    await page
      .getByRole("alert")
      .filter({ hasText: "Fixture rejection" })
      .waitFor();
    if ((await field.inputValue()) !== name || attempts !== 1 || accepted !== 1)
      throw new Error("Rejected draft was not retained");
    mark("retry");
    const retry = await saveFrame(button("Guardar"));
    await page.getByText("Cambios guardados.", { exact: true }).waitFor();
    await page.waitForFunction(() =>
      Number.isFinite(window.__requestConfirmedMs),
    );
    const confirmationMs = await page.evaluate(
      () => window.__requestConfirmedMs,
    );
    if (attempts !== 2 || accepted !== 2)
      throw new Error("Unexpected retry count");
    mark("reload");
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.request().method() === "GET" &&
          new URL(r.url()).pathname === root + "/" + id &&
          r.ok(),
      ),
      page.reload(),
    ]);
    await field.waitFor();
    if ((await field.inputValue()) !== name)
      throw new Error("Saved name missing");
    result = {
      rejectedFeedbackMs: rejected.ms,
      retryFeedbackMs: retry.ms,
      confirmationMs,
      savingLabel: rejected.saving && retry.saving,
      executionLabel: rejected.executing || retry.executing,
      retained: true,
      reloaded: true,
      attempts,
    };
  } finally {
    if (id && accepted && !page.isClosed()) {
      if (result) mark("cleanup");
      if (!result)
        await page.goto(
          base + "/?cleanup=1#/savia-request?tenantId=18&flow=" + id,
        );
      await field.waitFor();
      if ((await page.locator("#workspace-flow-selector").inputValue()) !== id)
        throw new Error("Cleanup scope changed");
      await page
        .locator("header")
        .getByRole("button", { name: "Eliminar", exact: true })
        .click();
      await Promise.all([
        page.waitForResponse(
          (r) =>
            r.request().method() === "DELETE" &&
            new URL(r.url()).pathname === root + "/" + id &&
            r.ok(),
        ),
        page
          .getByRole("dialog")
          .getByRole("button", { name: "Eliminar", exact: true })
          .click(),
      ]);
    }
  }
  if (!deleted) throw new Error("Missing cleanup");
  return { ...result, deleted };
}
