// Run the actual workspace against disposable D1. Only the Companion model
// output, identity and empty store catalog are fixtures. No live AI or tenant.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Browser } from "@playwright/test";
import { createServer } from "vite";
import { getPlatformProxy } from "wrangler";
import { pluginAuthoringRequestSchema } from "@savia/studio-shared/plugin-authoring";
import { applyDraftPatch } from "@savia/studio-shared/plugin-draft-diff";
import type {
  PluginPendingProposal,
  PluginProjectFiles,
  PluginProjectRevision,
} from "@savia/studio-shared/plugin-projects";
import { createStudioApp } from "../../../packages/studio-server/src/index.ts";
import type { Env } from "../../../packages/studio-server/src/context.ts";
import { migrationStatements } from "../../../packages/studio-server/test/migration-statements.ts";
import {
  createPluginAuthoringService,
  type AuthoringStreamEvent,
} from "../../api/src/assistant/plugin-authoring.ts";
import { createCompanionRunnerModel } from "../../api/src/companion-runner/model.ts";
import { pluginCheckBrowser } from "./plugin-check-browser.mts";
import { exampleDrafts } from "./preview-plugin-diff.mts";

const studio = fileURLToPath(
  new URL("../../../packages/studio-server/", import.meta.url),
);
type RequestData = ReturnType<typeof pluginAuthoringRequestSchema.parse>;
type Draft = {
  files: PluginProjectFiles;
  pendingProposal?: PluginPendingProposal | null;
};
const principalId = "studio-test";
const app = createStudioApp("12", {
  seedObjects: [],
  principalId,
  canManageExtension: () => true,
});
const prompts: RequestData[] = [];
const outputs: unknown[] = [];
const model = createCompanionRunnerModel(async () => {
  assert(outputs.length, "Unrequested Runner job");
  return {
    id: "test",
    model: "muse-ember-1.1",
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: JSON.stringify(outputs.shift()),
        },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
});
const service = createPluginAuthoringService(
  {
    assertTenantAdministrator: async () => {},
    effectiveConfigurationForTenant: async () => ({ model: "unused" }),
    effectiveConfigurationForPlatformTenant: async () => ({ model: "unused" }),
  } as never,
  { resolveCompanionModel: async () => model },
);

async function author(request: unknown) {
  const input = pluginAuthoringRequestSchema.parse(request);
  assert.equal(input.provider, "companion-runner");
  prompts.push(input);
  const prepared = await service.prepareStream({ principalId, ...input });
  const events: AuthoringStreamEvent[] = [];
  await service.runStream(prepared, (event) => {
    events.push(event);
  });
  assert.equal(events.at(-1)?.type, "result");
  return events
    .map((event) => "data: " + JSON.stringify(event) + "\n\n")
    .join("");
}

process.env.SAVIA_ADMIN_IGNORE_ENV_FILES = "true";
process.env.SAVIA_DEV_USE_LOCAL_API = "true";
const db = await getPlatformProxy<Env["Bindings"]>({
  configPath: join(studio, "wrangler.jsonc"),
  persist: false,
});
let server: Awaited<ReturnType<typeof createServer>> | undefined;
let browser: Browser | undefined;
try {
  const migrations = join(studio, "migrations");
  for (const file of (await readdir(migrations))
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    for (const sql of migrationStatements(
      await readFile(join(migrations, file), "utf8"),
    ))
      await db.env.DB.prepare(sql).run();
  }
  server = await createServer({
    logLevel: "error",
    cacheDir: "node_modules/.vite-plugin-studio-check",
    server: { host: "127.0.0.1", port: 0, hmr: false, open: false },
  });
  await server.listen();
  const origin = new URL(server.resolvedUrls!.local[0]).origin;
  const entry = "/plugin-studio-check.html";
  const html = await server.transformIndexHtml(
    entry,
    '<!doctype html><html lang="es"><head><meta charset="utf-8"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/plugin-studio.tsx"></script></body></html>',
  );
  browser = await pluginCheckBrowser.launch();
  const page = await browser.newPage({
    viewport: { width: 1360, height: 880 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(20000);
  const errors: Error[] = [];
  let projectPath = "";
  page.on("pageerror", (error) => errors.push(error));
  await page.route("**/*", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      method = request.method();
    if (!/^https?:$/.test(url.protocol)) return route.continue();
    try {
      assert.equal(url.origin, origin, "Unexpected external request");
      if (url.pathname === entry)
        return route.fulfill({ contentType: "text/html", body: html });
      if (!url.pathname.startsWith("/fixture/")) {
        assert.equal(method, "GET");
        assert(!url.pathname.startsWith("/api/"));
        return route.continue();
      }
      const path = url.pathname.slice("/fixture".length);
      if (
        path === "/api/assistant/plugin-authoring/stream" &&
        method === "POST"
      )
        return route.fulfill({
          contentType: "text/event-stream",
          body: await author(request.postDataJSON()),
        });
      if (
        method === "GET" &&
        ["/api/plugin-store", "/api/plugin-store/registry"].includes(path)
      )
        return route.fulfill({ json: { data: [], canPublish: false } });
      assert(
        path === "/api/plugin-projects" ||
          path.startsWith("/api/plugin-projects/"),
        "Unexpected API call: " + path,
      );
      assert(["GET", "PUT"].includes(method));
      const response = await app.request(
        origin + path + url.search,
        {
          method,
          headers: { "content-type": "application/json" },
          body: request.postData(),
        },
        db.env,
      );
      assert.equal(response.status, 200, path);
      if (method === "PUT") projectPath = path;
      return route.fulfill({
        status: response.status,
        contentType: "application/json",
        body: await response.text(),
      });
    } catch (reason) {
      errors.push(reason as Error);
      return route.abort();
    }
  });
  async function read<T>(suffix = ""): Promise<T> {
    const response = await app.request(
      origin + projectPath + suffix,
      {},
      db.env,
    );
    assert.equal(response.status, 200);
    return ((await response.json()) as { data: T }).data;
  }
  const revisions = () => read<PluginProjectRevision[]>("/revisions");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const click = (name: string) => button(name).click();
  const frame = page.frameLocator(".plugin-ide-frame");
  const input = page.getByLabel("Texto visible", { exact: true });
  const saved = () =>
    expect(page.locator("[data-save-state]")).toHaveAttribute(
      "data-save-state",
      "saved",
      { timeout: 15000 },
    );
  const ready = (n: number) =>
    expect(page.locator(".plugin-ide-verification")).toContainText(
      n + "/" + n + " correctas",
      { timeout: 22000 },
    );
  async function send(prompt: string, output: unknown) {
    outputs.push(output);
    await page.locator("#plugin-ide-prompt").fill(prompt);
    await click("Enviar a la IA");
  }
  await page.goto(origin + entry);
  await button("Crear con Runner").waitFor({ timeout: 60000 });
  await click("Crear con Runner");
  await page.locator("#plugin-ide-prompt").waitFor({ timeout: 60000 });
  await saved();
  const base = (await read<Draft>()).files;
  await send("Create a counter", {
    message: "Created",
    files: {
      ...base,
      "entry.tsx": base["entry.tsx"].replace("Savia plugin", "Score"),
    },
  });
  await ready(2);
  await expect(frame.getByTestId("counter-value")).toHaveText("Counter: 0");
  await click("Editar visualmente");
  await input.waitFor();
  await frame.getByTestId("counter-add").click();
  await expect(input).toHaveValue("Add one");
  await expect(frame.getByTestId("counter-value")).toHaveText("Counter: 0");
  await click("Pedir a Runner");
  await send("Rename action", {
    message: "Changed",
    edits: [{ file: "entry.tsx", find: "Add one", replace: "Add point" }],
  });
  await expect(frame.getByTestId("counter-add")).toHaveText("Add point", {
    timeout: 20000,
  });
  await ready(2);
  assert.equal(prompts.at(-1)?.runnerEdit?.selection?.tag, "button");
  assert.equal((await revisions()).length, 1);
  await click("Aplicar cambios");
  await expect(page.locator(".plugin-ide-proposal")).toHaveCount(0);
  await send("Change increment", {
    message: "Broken",
    edits: [{ file: "entry.tsx", find: "count += 1", replace: "count += 3" }],
  });
  await expect(page.locator(".plugin-ide-verification")).toContainText(
    "Paso 3",
    { timeout: 20000 },
  );
  await expect(button("Aplicar cambios")).toBeDisabled();
  await expect(button("Publicar y activar en este espacio")).toBeDisabled();
  await click("Corregir con Runner");
  assert.equal(prompts.length, 3);
  outputs.push({
    message: "Fixed",
    edits: [
      {
        file: "entry.tsx",
        find: "count += 3",
        replace: "count += 1 /* point */",
      },
    ],
  });
  await click("Enviar a la IA");
  await ready(2);
  assert.equal(prompts.at(-1)?.runnerEdit?.repairPreview, true);
  assert.match(
    prompts.at(-1)?.diagnostics ?? "",
    /preview\.json checks\[0\]\.steps\[2\]/,
  );
  await click("Descartar propuesta");
  await saved();
  await click("Volver a proyectos");
  console.log("Runner creation, targeted editing, checks and repair passed.");

  const { base: tasks } = await exampleDrafts();
  projectPath = "/api/plugin-projects/" + randomUUID();
  const created = await app.request(
    origin + projectPath,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        version: 0,
        provider: "companion-runner",
        files: tasks,
        history: [],
      }),
    },
    db.env,
  );
  assert.equal(created.status, 200);
  await page.reload();
  await click("Example Tasks");
  await click("Editar visualmente");
  await input.waitFor();
  await frame.getByText("Example Tasks", { exact: true }).first().click();
  await expect(input).toHaveValue("Example Tasks");
  const title = 'Tareas <Q4> "equipo" 😀';
  await input.fill(title);
  await frame.getByText("New record", { exact: true }).click();
  await expect(input).toHaveValue("New record");
  await input.fill("Nueva tarea");
  await click("Probar cambios");
  await ready(1);
  await expect(frame.locator("[data-savia-visual]")).toHaveCount(0);
  await expect(frame.locator("h1").first()).toHaveText(title);
  await saved();
  const pending = await read<Draft>();
  assert(pending.pendingProposal?.visual);
  const patch = pending.pendingProposal.patch;
  assert.equal(patch.edits.length, 1);
  assert.equal(
    patch.edits[0].file,
    "src/packages/plugin-example-tasks/entry.tsx",
  );
  assert(Buffer.byteLength(JSON.stringify(patch)) < 1024);
  assert.deepEqual(pending.files, tasks);
  assert.equal((await revisions()).length, 1);
  const candidate = await applyDraftPatch(tasks, patch);
  assert.equal(candidate["entry.tsx"], tasks["entry.tsx"]);
  async function downloadJson(name: string) {
    const download = page.waitForEvent("download");
    await click(name);
    const path = await (await download).path();
    assert(path);
    return JSON.parse(await readFile(path, "utf8"));
  }
  assert.deepEqual(await downloadJson("Descargar diff"), patch);
  await click("Volver a proyectos");
  await click("Example Tasks");
  await expect(button("Aplicar cambios")).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await click("Probar propuesta");
  await ready(1);
  await frame.getByRole("button", { name: "Nueva tarea" }).click();
  await expect(frame.locator("input").last()).toBeVisible();
  await click("Aplicar al borrador");
  await expect.poll(async () => (await revisions()).length).toBe(2);
  await saved();
  assert.deepEqual((await read<Draft>()).files, candidate);
  await click("Historial");
  await page.getByRole("button", { name: /Versión 1\b/ }).click();
  await page.getByText("Exportar comparación", { exact: true }).click();
  const original = await downloadJson("Descargar base");
  assert.equal(original.format, "savia.plugin-ide-project");
  const cumulative = await downloadJson("Descargar diff acumulado");
  assert.deepEqual(
    await applyDraftPatch(original.files, cumulative),
    candidate,
  );
  await click("Probar versión");
  await ready(1);
  await expect(button("Editar visualmente")).toBeDisabled();
  await expect(
    frame.getByText("Example Tasks", { exact: true }).first(),
  ).toBeVisible();
  await page.locator(".plugin-ide-preview-target button").last().click();
  await click("Restaurar versión");
  await click("Confirmar restauración");
  await expect
    .poll(async () => (await revisions()).map((row) => row.origin))
    .toEqual(["restore", "visual", "initial"]);
  assert.deepEqual((await read<Draft>()).files, tasks);
  assert.deepEqual(errors, []);
  assert.equal(prompts.length, 4);
  assert.equal(outputs.length, 0);
  console.log(
    "Visual diff, export, reopen, mobile preview, apply and restore passed. No publication or external requests.",
  );
} finally {
  await browser?.close();
  await server?.close();
  await db.dispose();
}
