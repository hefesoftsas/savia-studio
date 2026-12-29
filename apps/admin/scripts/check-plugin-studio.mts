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
import { serializePluginProject } from "@savia/plugin-authoring/project";
import { privateTasksDraft, exampleDrafts } from "./preview-plugin-diff.mts";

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
  // The first navigation can include Vite's cold dependency optimization.
  page.setDefaultNavigationTimeout(150000);
  if (process.env.SAVIA_STUDIO_SCREENSHOTS) {
    page.on("pageerror", (error) =>
      console.error("Workspace error", error.message.slice(0, 200)),
    );
  }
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
  const click = (name: string) => {
    if (process.env.SAVIA_STUDIO_SCREENSHOTS)
      console.log("Studio action", name);
    return button(name).click();
  };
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
  async function restoreSelected() {
    await click("Restaurar versión");
    await click("Confirmar restauración");
    // Wait for the selected revision to close after the server commit, not
    // an earlier "saved" state from before the restore was enqueued.
    await expect(button("Todas las versiones")).toHaveCount(0, {
      timeout: 30000,
    });
    await saved();
  }
  async function send(prompt: string, output: unknown) {
    outputs.push(output);
    await page.locator("#plugin-ide-prompt").fill(prompt);
    await click("Enviar a la IA");
  }
  console.log("Loading the Studio workspace from local Vite.");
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
  await input.waitFor({ timeout: 45000 });
  // The preview is localized. The inspector edits the original source values.
  const localizedTitle = "Tareas de ejemplo";
  await frame
    .getByRole("heading", { name: localizedTitle, exact: true })
    .click();
  await expect(input).toHaveValue("Example Tasks");
  const title = 'Tareas <Q4> "equipo" 😀';
  await input.fill(title);
  await frame.getByRole("button", { name: "Nueva tarea", exact: true }).click();
  await expect(input).toHaveValue("New task");
  const updatedAction = "Añadir tarea de prueba";
  await input.fill(updatedAction);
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
  await frame.getByRole("button", { name: updatedAction, exact: true }).click();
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
    frame.getByRole("heading", { name: localizedTitle, exact: true }),
  ).toBeVisible();
  await page.locator(".plugin-ide-preview-target button").last().click();
  await restoreSelected();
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
  await click("Volver a proyectos");
  await page.setViewportSize({ width: 1360, height: 880 });
  const starter = privateTasksDraft(tasks);
  const sourceId = JSON.parse(starter["savia-extension.json"]).id;
  const previousPath = projectPath;
  const chooser = page.waitForEvent("filechooser");
  await click("Importar copia privada");
  await (
    await chooser
  ).setFiles({
    name: "tasks-starter.json",
    mimeType: "application/json",
    buffer: Buffer.from(serializePluginProject(starter)),
  });
  await button("Editar visualmente").waitFor();
  await saved();
  assert.notEqual(projectPath, previousPath);
  const originalCopy = (await read<Draft>()).files;
  assert.notEqual(
    JSON.parse(originalCopy["savia-extension.json"]).id,
    sourceId,
  );
  assert.equal(
    originalCopy["original-source.json"],
    starter["original-source.json"],
  );
  assert.deepEqual(
    (await revisions()).map((row) => row.origin),
    ["initial"],
  );

  const capture = async (name: string) => {
    if (process.env.SAVIA_STUDIO_SCREENSHOTS)
      await page.screenshot({
        path: join(process.env.SAVIA_STUDIO_SCREENSHOTS, name + ".png"),
      });
  };
  const inspector = page.locator(".plugin-visual-inspector");
  const order = inspector.locator(".plugin-visual-order button");
  const table = frame.getByTestId("tasks-table");
  const tableRows = table.locator("tbody tr");
  const pickTable = async () => {
    await tableRows.first().locator("td").first().click();
    await expect(
      inspector.getByLabel("Elemento seleccionado").locator("option:checked"),
    ).toHaveText("Tabla");
  };
  await click("Editar visualmente");
  await input.waitFor();
  await expect(tableRows).toHaveCount(4);
  await expect(order).toHaveCount(2);
  if (pluginCheckBrowser.name() === "chromium") {
    // The opaque frame can only ask for a move. Until confirmation in the
    // host the original order remains intact.
    await frame.locator("header h1").dragTo(frame.locator("header h1 + p"));
    const confirm = inspector.getByRole("button", {
      name: /^Mover .*Example Tasks/,
    });
    await expect(confirm).toBeVisible();
    await expect(order.first()).toContainText("Example Tasks");
    await confirm.click();
    await expect(order.last()).toContainText("Example Tasks", {
      timeout: 30000,
    });
    await click("Subir");
    await expect(order.first()).toContainText("Example Tasks", {
      timeout: 30000,
    });
  }
  await order.first().dragTo(order.last());
  await expect(order.last()).toContainText("Example Tasks", { timeout: 30000 });
  await expect(frame.locator("header h1:first-of-type")).toBeVisible();
  await expect(frame.locator("header h1 + p")).toHaveCount(0);
  await click("Subir");
  await expect(order.first()).toContainText("Example Tasks", {
    timeout: 30000,
  });
  await click("Duplicar");
  await expect(order).toHaveCount(3, { timeout: 30000 });
  await expect(frame.locator("header h1")).toHaveCount(2);
  await click("Eliminar");
  await expect(order).toHaveCount(2, { timeout: 30000 });
  await expect(frame.locator("header h1")).toHaveCount(1);
  await click("Descartar edición");
  await expect(order.first()).toContainText("Example Tasks", {
    timeout: 30000,
  });
  await expect(button("Descartar edición")).toHaveCount(0);
  await frame.locator("header h1").click();
  await input.fill("Tareas del equipo");
  await pickTable();
  await expect(input).toHaveCount(0);
  const background = inspector.getByLabel("Fondo HEX");
  await background.fill("#e9f5ff");
  await expect(table).toHaveCSS("background-color", "rgb(233, 245, 255)");
  await click("Restablecer estilo");
  await expect(table).not.toHaveCSS("background-color", "rgb(233, 245, 255)");
  await background.fill("#e9f5ff");
  await inspector.getByLabel("Letra", { exact: true }).fill("16");
  await inspector.getByLabel("Margen", { exact: true }).fill("4");
  await expect(table).toHaveCSS("font-size", "16px");
  await expect(table).toHaveCSS("margin-top", "4px");
  await expect(button("Probar cambios")).toBeEnabled();
  await inspector.locator(".plugin-visual-fields").evaluate((node) => {
    node.scrollTop = 0;
  });
  await capture("tasks-inspector");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(button("Probar cambios")).toBeVisible();
  await capture("tasks-inspector-phone");
  await page.setViewportSize({ width: 1360, height: 880 });
  await click("Probar cambios");
  await ready(1);
  await expect(table).toHaveCSS("background-color", "rgb(233, 245, 255)");
  await expect(frame.locator("header h1")).toHaveText("Tareas del equipo");
  await saved();
  const visualPatch = (await read<Draft>()).pendingProposal!.patch;
  assert.deepEqual(visualPatch.edits.map((edit) => edit.file).sort(), [
    "src/packages/plugin-example-tasks/entry.tsx",
    "src/packages/plugin-ui/src/workbench.tsx",
  ]);
  assert(Buffer.byteLength(JSON.stringify(visualPatch)) < 4096);
  const submit = async () => {
    await click("Aplicar cambios");
    await expect(page.locator(".plugin-ide-proposal")).toHaveCount(0);
    await saved();
  };
  await submit();
  const design = (await read<Draft>()).files;
  assert.deepEqual(await applyDraftPatch(originalCopy, visualPatch), design);
  await click("Editar visualmente");
  await input.waitFor();
  await pickTable();
  await click("Pedir a Runner");
  await send("Añade un filtro de tareas urgentes", {
    message: "Added urgent filter",
    edits: [
      {
        file: "entry.tsx",
        find: 'filters: [{ value: "all", label: "All" }]',
        replace:
          'filters: [{ value: "all", label: "Todas" }, {value:"urgent",label:"Urgentes"}]',
      },
      {
        file: "entry.tsx",
        find: "matches: () => true",
        replace:
          'matches: (record, filter) => filter === "all" || String(record.name).startsWith("Urgente")',
      },
    ],
  });
  await expect(frame.getByTestId("filter-urgent")).toBeVisible({
    timeout: 30000,
  });
  await ready(1);
  assert.equal(prompts.at(-1)?.runnerEdit?.selection?.tag, "table");
  assert.equal(
    prompts.at(-1)?.runnerEdit?.path,
    "src/packages/plugin-example-tasks/entry.tsx",
  );
  await expect(tableRows).toHaveCount(4);
  await frame.getByTestId("filter-urgent").click();
  await expect(tableRows).toHaveCount(2);
  await frame.getByTestId("filter-all").click();
  await expect(tableRows).toHaveCount(4);
  await submit();
  await page.locator(".plugin-ide-verification > button").click();
  await click("Generar pruebas con Runner");
  // The table becomes a card list on mobile. Exercise search and the real
  // result summary in both layouts, in addition to their distinct filters.
  const checks = [
    {
      name: "Buscar tareas urgentes",
      steps: [
        {
          action: "expectText",
          testId: "tasks-summary",
          text: "4 registros · Valores",
        },
        { action: "fill", testId: "tasks-search", value: "Urgente" },
        {
          action: "expectText",
          testId: "tasks-summary",
          text: "2 registros · Valores",
        },
        { action: "fill", testId: "tasks-search", value: "" },
        {
          action: "expectText",
          testId: "tasks-summary",
          text: "4 registros · Valores",
        },
      ],
    },
  ];
  await send("Comprueba la búsqueda de tareas urgentes", {
    message: "Added checks",
    checks: checks.map((check) => ({
      ...check,
      steps: check.steps.map(({ action, testId, text, value }) => ({
        action,
        testId,
        value: text ?? value,
      })),
    })),
  });
  await ready(2);
  const requested = prompts.at(-1)?.runnerEdit;
  assert(requested?.generateChecks);
  assert.deepEqual(
    requested.testTargets?.map((target) => target.testId).sort(),
    [
      "filter-all",
      "filter-urgent",
      "tasks-search",
      "tasks-summary",
      "tasks-table",
    ],
  );
  await saved();
  const withChecks = await read<Draft>();
  assert.deepEqual(
    withChecks.pendingProposal!.patch.edits.map((edit) => edit.file),
    ["preview.json"],
  );
  await submit();
  const snapshot = (await read<Draft>()).files;
  assert.deepEqual(JSON.parse(snapshot["preview.json"]).checks, checks);
  assert.equal(
    snapshot["original-source.json"],
    withChecks.files["original-source.json"],
  );
  for (const [label, width] of [
    ["Móvil", 390],
    ["Tableta", 768],
    ["Escritorio", 1280],
  ] as const) {
    await click(label + " · " + width + " px");
    await expect(page.locator(".plugin-preview-viewport")).toHaveAttribute(
      "data-width",
      String(width),
    );
    await ready(2);
    await expect
      .poll(() => frame.locator("body").evaluate(() => window.innerWidth))
      .toBe(width);
    if (width === 390) {
      const cards = frame.getByRole("list", { name: "Lista de registros" });
      await expect(cards.getByRole("listitem")).toHaveCount(4);
      await expect(table).toHaveCount(0);
      await capture("tasks-mobile");
    } else {
      await expect(tableRows).toHaveCount(4);
    }
  }
  const historyRows = await revisions();
  assert.deepEqual(
    historyRows.map((row) => row.origin),
    ["runner", "runner", "visual", "initial"],
  );
  assert(historyRows.slice(0, 3).every((row) => row.kind === "diff"));
  await click("Historial");
  await page.getByRole("button", { name: /Versión 1\b/ }).click();
  await click("Comparar vistas");
  const dialog = page.getByRole("dialog", { name: "Comparar vistas" });
  const before = dialog.frameLocator("iframe").first();
  const after = dialog.frameLocator("iframe").last();
  await expect(before.locator("header h1")).toHaveText(localizedTitle, {
    timeout: 30000,
  });
  await expect(after.locator("header h1")).toHaveText("Tareas del equipo", {
    timeout: 30000,
  });
  // Fit starts each comparison at half the available pane width. Explicitly
  // select desktop before exercising the table and its visual styles.
  await dialog.getByRole("button", { name: "Escritorio · 1280 px" }).click();
  await expect(after.getByTestId("filter-urgent")).toBeVisible();
  await expect(dialog.locator("iframe").first()).toHaveAttribute(
    "sandbox",
    "allow-scripts",
  );
  await capture("tasks-compare");
  await dialog
    .getByLabel("Comparar con")
    .selectOption(String(historyRows[2].version));
  await expect(after.getByTestId("tasks-table")).toHaveCSS(
    "background-color",
    "rgb(233, 245, 255)",
    { timeout: 20000 },
  );
  await expect(after.getByTestId("filter-urgent")).toHaveCount(0);
  await dialog.getByRole("button", { name: /Ver cambios de código/ }).click();
  await expect(dialog.locator(".plugin-comparison-files button")).toHaveCount(
    2,
  );
  await expect(dialog.locator(".plugin-comparison-files")).not.toContainText(
    "preview.json",
  );
  await dialog.getByLabel("Comparar con").selectOption("draft");
  await expect(dialog.locator(".plugin-comparison-files")).toContainText(
    "preview.json",
  );
  await dialog.getByRole("button", { name: "Visual", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.getByRole("button", { name: "Móvil · 390 px" }).click();
  const mobileRecords = after.getByRole("list", { name: "Lista de registros" });
  await expect(mobileRecords.getByRole("listitem")).toHaveCount(4, {
    timeout: 30000,
  });
  await after.getByText("Filtros", { exact: true }).click();
  const filter = after.getByRole("combobox", { name: "Mostrar" });
  await filter.selectOption("urgent");
  await expect(mobileRecords.getByRole("listitem")).toHaveCount(2);
  await filter.selectOption("all");
  await expect(mobileRecords.getByRole("listitem")).toHaveCount(4);
  await capture("tasks-compare-phone");
  await click("Cerrar comparación");
  await page.setViewportSize({ width: 1360, height: 880 });
  assert.deepEqual((await read<Draft>()).files, snapshot);
  await restoreSelected();
  const restoredRows = await revisions();
  assert.equal(restoredRows[0].origin, "restore");
  assert.equal(restoredRows[0].restoredFrom, historyRows.at(-1)!.version);
  assert.equal(restoredRows[0].kind, "diff");
  assert.deepEqual(restoredRows.slice(1), historyRows);
  assert.deepEqual((await read<Draft>()).files, originalCopy);
  await click("Ejecutar vista previa");
  await ready(1);
  await expect(tableRows).toHaveCount(4);
  await expect(frame.getByTestId("filter-urgent")).toHaveCount(0);
  await expect(frame.locator("header h1")).toHaveText(localizedTitle);
  assert.equal(prompts.length, 6);
  assert.equal(outputs.length, 0);
  assert.deepEqual(errors, []);
  console.log(
    "Tasks private import, drag, structure, styles, focused Runner, generated checks, viewport widths, version comparison and restore passed.",
  );
} catch (reason) {
  if (process.env.SAVIA_STUDIO_SCREENSHOTS && browser) {
    const page = browser.contexts()[0]?.pages()[0];
    await page
      ?.screenshot({
        path: join(process.env.SAVIA_STUDIO_SCREENSHOTS, "failure.png"),
        timeout: 8000,
      })
      .catch(() => {});
  }
  throw reason;
} finally {
  await browser?.close();
  await server?.close();
  await db.dispose();
}
