import assert from "node:assert/strict";

// Measure from the real click to the first frame containing the result.
// Playwright locator polling is deliberately outside the timed interval.
async function openPanel(page, button, text) {
  await page.evaluate((target) => {
    document.addEventListener(
      "click",
      () => {
        const start = performance.now();
        const frame = () => {
          if (document.body.innerText.includes(target))
            performance.measure(target, { start, end: performance.now() });
          else if (performance.now() - start < 15_000)
            requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      },
      { capture: true, once: true },
    );
  }, text);
  await button.click();
  const duration = await page.waitForFunction(
    (name) => performance.getEntriesByName(name, "measure")[0]?.duration,
    text,
  );
  return Math.round(await duration.jsonValue());
}

export function createPanelFixture(apiPath) {
  const thread = {
    id: "900e756f-088f-49b3-9f28-0156cd4e4687",
    userId: "test",
    revision: 1,
    messages: [],
    messageCount: 0,
    title: "Local thread",
    createdAt: "2026-11-20T00:00:00Z",
    updatedAt: "2026-11-20T00:00:00Z",
  };
  const scope = {
    activeTenantId: 42,
    tenants: [
      { id: 42, name: "Local tenant" },
      { id: 44, name: "Second tenant" },
    ],
  };
  const activeTenant = "/v1/assistant/active-tenant";
  let historyReads = 0;
  let assistantReads = 0;
  let assistantWrites = 0;
  let tenantReads = 0;
  const verification = Promise.withResolvers();
  return {
    respond(method, path, json) {
      if (path === apiPath + "/record-history/projects/p1") {
        historyReads++;
        json({ data: [], enabled: true, retentionDays: 30 });
        return true;
      }
      if (!path.includes("/assistant/")) return false;
      if (method !== "GET") {
        assistantWrites++;
        json({ error: "Read-only test" }, 405);
        return true;
      }
      assistantReads++;
      if (path === "/api/assistant/threads") json({ threads: [thread] });
      else if (path === "/api/assistant/threads/" + thread.id) json(thread);
      else if (path === activeTenant) {
        if (++tenantReads === 2)
          void verification.promise.then(() => json(scope));
        else json(scope);
      } else return false;
      return true;
    },
    async check(page, row) {
      const dialog = page.getByRole("dialog").first();
      const close = dialog
        .getByRole("button", { name: "Cerrar", exact: true })
        .last();
      // A background install of the offline shell is separate from the
      // scripts the document actually requests for the table.
      const optionalAssets = () =>
        page.evaluate(() =>
          performance
            .getEntriesByType("resource")
            .filter(
              (entry) =>
                ["script", "link"].includes(entry.initiatorType) &&
                /\/(automation|operations|screen-guide)-[\w-]{8}\.js$/.test(
                  entry.name,
                ),
            )
            .map((entry) => new URL(entry.name).pathname),
        );
      assert.deepEqual(await optionalAssets(), []);
      await page.getByRole("button", { name: "Guía rápida" }).click();
      const tip = page.locator("dialog[open] #access-tip");
      await tip.waitFor();
      assert.doesNotMatch(await tip.innerText(), /^Espera a que se cargue/);
      assert.ok(
        (await optionalAssets()).some((path) =>
          path.includes("/screen-guide-"),
        ),
      );
      await page.getByRole("button", { name: "Cerrar guía" }).click();
      await tip.waitFor({ state: "hidden" });
      await row.click();
      const history = dialog.getByText("Historial", { exact: true });
      await history.waitFor();
      assert.equal(historyReads, 0);
      const historyMs = await openPanel(
        page,
        history,
        "No hay cambios conservados",
      );
      await close.click();
      await dialog.waitFor({ state: "hidden" });
      const importMs = await openPanel(
        page,
        page.getByRole("button", { name: "Importar", exact: true }),
        "Seleccionar CSV",
      );
      const input = dialog.getByLabel("Seleccionar CSV");
      assert.equal(await input.getAttribute("accept"), ".csv,text/csv");
      assert.ok(
        (await optionalAssets()).some((path) =>
          /\/(automation|operations)-/.test(path),
        ),
      );
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      const launcher = page.getByRole("button", { name: "Abrir asistente" });
      await launcher.focus();
      assert.equal(assistantReads, 0);
      const assistantMs = await openPanel(page, launcher, "Tenant activo");
      const editor = dialog.getByLabel("Mensaje para el asistente");
      const text = "Unsent local draft";
      await editor.fill(text);
      await close.click();
      await dialog.waitFor({ state: "hidden" });
      await launcher.click();
      await editor.waitFor();
      assert.equal(await editor.inputValue(), "");
      verification.resolve();
      await page.waitForFunction(
        (value) =>
          document.querySelector('[role="dialog"] textarea')?.value === value,
        text,
      );
      assert.equal(tenantReads, 2);
      assert.equal(assistantWrites, 0);
      return { historyMs, importMs, assistantMs, draftRestored: true };
    },
  };
}
