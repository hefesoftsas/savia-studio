// Exercise the compiled Admin, its real service worker and IndexedDB with a
// loopback-only API. No deployed environment, account or access tokens needed.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadPlaywright } from "./measure-navigation.mjs";
import { createPanelFixture } from "./record-panel-fixture.mjs";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    page: { type: "boolean", default: false },
    "two-tabs": { type: "boolean", default: false },
    upgrade: { type: "boolean", default: false },
    panels: { type: "boolean", default: false },
    webkit: { type: "boolean", default: false },
    recover: { type: "string" },
    "startup-photo-ms": { type: "string" },
    "startup-api-ms": { type: "string" },
    "startup-bootstrap-ms": { type: "string" },
  },
});
const [dist] = positionals;
const {
  page: fullPage,
  "two-tabs": twoTabs,
  recover: recovery,
  "startup-photo-ms": photoDelay,
  "startup-api-ms": apiDelay,
  "startup-bootstrap-ms": bootstrapDelay,
} = values;
if (
  !dist ||
  positionals.length !== 1 ||
  (bootstrapDelay !== undefined &&
    (apiDelay === undefined || !/^\d{1,4}$/.test(bootstrapDelay))) ||
  (values.upgrade &&
    (values.panels || photoDelay !== undefined || apiDelay !== undefined)) ||
  (values.panels &&
    (recovery ||
      fullPage ||
      twoTabs ||
      photoDelay !== undefined ||
      apiDelay !== undefined)) ||
  (recovery !== undefined && !["server", "local"].includes(recovery)) ||
  (photoDelay !== undefined &&
    (!/^\d{1,4}$/.test(photoDelay) || recovery || fullPage || twoTabs)) ||
  (apiDelay !== undefined &&
    (!/^\d{1,4}$/.test(apiDelay) ||
      Number(apiDelay) > 2000 ||
      photoDelay !== undefined ||
      recovery ||
      fullPage ||
      twoTabs))
)
  throw new Error(
    "Expected a build directory, optional --webkit and --panels, --startup-api-ms=0..2000 [--startup-bootstrap-ms=0..9999], --startup-photo-ms=0..9999 or offline options --page, --two-tabs, --upgrade, --recover=local|server",
  );
const { chromium, webkit } = await loadPlaywright();
const useServer = recovery === "server";
const concurrentName = "Concurrent server value";
const engine = values.webkit ? webkit : chromium;
const browser = await engine.launch({ headless: true });
const object = {
  name: "projects",
  label: "Projects",
  description: "",
  config: {
    version: 2,
    fields: { name: { type: "Textbox", label: "Nombre" } },
    fieldOrder: ["name"],
    ...(fullPage ? { studio: { screen: { editMode: "page" } } } : {}),
  },
};
let record = {
  id: "p1",
  _version: 1,
  name: "Local fixture project",
  created_at: "2026-12-01T10:00:00.000Z",
  updated_at: "2026-12-01T10:00:00.000Z",
};
const apiPath = "/v1/studio/42/api";
const panels = values.panels ? createPanelFixture(apiPath) : undefined;
let releasePhoto;
let denyCatalog = false;
const received = [];
const requests = new Map();
const errors = [];
let refreshFailures = 0;
let relationRequests = 0;
let attachmentRequests = 0;
let serverUnavailable = false;
let pushesInFlight = 0;
let maxConcurrentPushes = 0;
let serveUpdate = false;
const server = createServer(async (req, res) => {
  if (serverUnavailable) {
    req.socket.destroy();
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  const path = req.url.split("?")[0];
  const json = (o, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(o));
  };
  if (path.startsWith("/v1/") || path.startsWith("/api/")) {
    if (panels?.respond(req.method, path, json)) return;
    if (apiDelay !== undefined) {
      requests.set(path, (requests.get(path) ?? 0) + 1);
      if (Number(apiDelay)) await delay(Number(apiDelay));
      if (path === apiPath + "/bootstrap" && Number(bootstrapDelay))
        await delay(Number(bootstrapDelay));
    }
    if (path === "/api/auth/admin/refresh")
      return json({
        access_token: "local-browser-fixture",
        token_type: "Bearer",
        scope: "openid savia.api.read savia.api.write",
        expires_in: 300,
      });
    if (path === "/v1/identity/me")
      return json({
        data: {
          id: "test",
          attributes: {
            isActive: true,
            displayName: "Local member",
            globalRoles: [],
          },
          relationships: {
            memberships: [
              {
                role: "tenant_admin",
                attributes: { isActive: true },
                relationships: { tenant: { id: 42 } },
              },
            ],
          },
        },
      });
    if (path === "/api/auth/get-session") {
      if (releasePhoto) return json({ user: { image: null } });
      releasePhoto = () => json({ user: { image: null } });
      if (photoDelay !== undefined || apiDelay !== undefined)
        setTimeout(releasePhoto, Number(photoDelay ?? 0)).unref();
      return;
    }
    if (path === "/api/public/tenant-branding") return json({ data: null });
    if (path === "/v1/user-preferences/sidebar-navigation")
      return json({ data: { version: 2, presetVersion: 2, blocks: [] } });
    if (path === "/v1/user-preferences/appearance")
      return json({ data: null, hasSavedPreferences: false });
    if (path === "/v1/tenants/current")
      return json({
        data: { id: 42, name: "Local tenant", kind: "commercial" },
      });
    if (path === "/v1/tenant-workspaces" && denyCatalog)
      return json({ error: { message: "Workspace denied" } }, 403);
    if (path === "/v1/tenant-workspaces")
      return json({
        data: [
          {
            id: "tenant:42",
            tenantId: 42,
            label: "Local tenant",
            kind: "tenant",
            apiBasePath: "/v1/studio/42",
          },
        ],
      });
    if (path === "/v1/access-control/effective")
      return json({ grants: [{ action: "read", resource: "projects" }] });
    if (path === "/v1/workspace-options")
      return json({
        data: {
          moduleVersions: {},
          bookingTenantIds: [],
          pages: false,
          "companion-recordings": false,
          "my-day": true,
        },
      });
    if (path === apiPath + "/objects") return json({ data: [object] });
    if (path === apiPath + "/local-sync/manifest")
      return json({
        principalId: "test",
        policyRevision: 1,
        policyScope: "member",
        collections: [
          {
            name: object.name,
            object,
            capability: "read-write",
            schemaVersion: 1,
            latestSequence: record._version,
          },
        ],
      });
    if (path === apiPath + "/local-sync/pull/projects")
      return json({
        documents: [record],
        cursor: Buffer.from(
          JSON.stringify({ sequence: record._version }),
        ).toString("base64"),
        hasMore: false,
      });
    if (path === apiPath + "/local-sync/push/projects") {
      let str = "";
      for await (const chunk of req) str += chunk;
      const m = JSON.parse(str);
      received.push(m);
      // Give both tabs a chance to request the workspace lock while the
      // first request is still in flight.
      pushesInFlight++;
      maxConcurrentPushes = Math.max(maxConcurrentPushes, pushesInFlight);
      if (twoTabs) await delay(350);
      pushesInFlight--;
      if (recovery && received.length === 1) {
        record = {
          ...record,
          name: concurrentName,
          _version: 2,
          updated_at: "2026-12-04T10:00:00.000Z",
        };
        return json(
          {
            master: record,
            error: { message: "A concurrent change occurred" },
          },
          409,
        );
      }
      // Accept the first write but lose its acknowledgement. Only an exact replay can finish.
      const firstCommit = received.length === (recovery ? 2 : 1);
      if (firstCommit)
        record = {
          ...record,
          ...m.data,
          _version: record._version + 1,
          updated_at: "2026-12-05T10:00:00.000Z",
        };
      return json({ data: record }, firstCommit ? 503 : 200);
    }
    if (path === apiPath + "/records/projects")
      return json({ data: [record], total: 1, page: 1, perPage: 25 });
    if (path === apiPath + "/records/projects/p1")
      return json({ data: record });
    if (path === apiPath + "/record-detail/projects/p1")
      return json({ data: { record, relations: [] } });
    if (path.includes("realtime"))
      return json({ error: "No realtime in fixture" }, 503);
    if (path.endsWith("/bootstrap")) {
      res.setHeader("X-Savia-Bootstrap-Replica", "unchanged");
      return json({ ok: true });
    }
    if (path.includes("assistant"))
      return json({ data: [], threads: [], tenants: [], global: null });
    return json({ data: [], total: 0 });
  }
  if (path.includes("..") || !/^\/[a-zA-Z0-9_./-]*$/.test(path))
    return res.writeHead(400).end();
  try {
    const content = await readFile(
      join(dist, path === "/" ? "index.html" : path),
    );
    res.writeHead(200, {
      "Content-Type": path.endsWith(".js")
        ? "application/javascript"
        : path.endsWith(".css")
          ? "text/css"
          : path.endsWith(".png")
            ? "image/png"
            : path.endsWith(".svg")
              ? "image/svg+xml"
              : path.endsWith(".webmanifest")
                ? "application/manifest+json"
                : "text/html",
      "Content-Security-Policy":
        "connect-src 'self';default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:;style-src 'self' 'unsafe-inline'",
    });
    if (serveUpdate && path === "/sw.js") {
      // Change only the loopback response. Keep activation open long enough
      // to exercise controllerchange before the installed shell is ready.
      res.write(content);
      res.end(
        '\nself.addEventListener("activate", e => e.waitUntil(new Promise(resolve => setTimeout(resolve, 250))));',
      );
    } else res.end(content);
  } catch {
    res.writeHead(404).end();
  }
});
async function check() {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url =
    "http://127.0.0.1:" +
    server.address().port +
    "/#/studio?tenantId=42&object=projects&view=records";
  const ctx = await browser.newContext({ locale: "es-CO" });
  // In WebKit, Playwright's offline switch can also block service-worker
  // responses. Drop every loopback request and mirror the browser hint
  // across reloads, keeping the real cache and IndexedDB in the path.
  if (engine === webkit)
    await ctx.addInitScript(() =>
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        get: () => sessionStorage.getItem("fixture.offline") !== "yes",
      }),
    );
  const page = await ctx.newPage();
  let disconnected = false;
  let offlineCountRequests = 0;
  ctx.on("request", (request) => {
    if (
      disconnected &&
      new URL(request.url()).pathname === "/api/notifications/count"
    )
      offlineCountRequests++;
  });
  async function disconnect(value) {
    // Exclude requests already in flight at the transition.
    disconnected = false;
    if (engine === chromium) await ctx.setOffline(value);
    else {
      serverUnavailable = value;
      await Promise.all(
        ctx.pages().map((tab) =>
          tab.evaluate((offline) => {
            sessionStorage.setItem("fixture.offline", offline ? "yes" : "no");
            window.dispatchEvent(new Event(offline ? "offline" : "online"));
          }, value),
        ),
      );
    }
    disconnected = value;
  }
  page.setDefaultTimeout(15_000);
  page.on("requestfailed", (request) => {
    if (new URL(request.url()).pathname === "/api/auth/admin/refresh")
      refreshFailures++;
  });
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === apiPath + "/collection-relations") relationRequests++;
    if (path === apiPath + "/files/projects/p1") attachmentRequests++;
  });
  page.on("pageerror", (error) => errors.push(error.message));

  // Run this helper inside the page. Always close native connections so a
  // schema upgrade or full reload cannot be blocked by the test itself.
  async function replicaHas({ pending, ready, syncedSince }) {
    const name = (await indexedDB.databases()).find((d) =>
      d.name.startsWith("savia-local-v1:"),
    )?.name;
    if (!name) return false;
    const read = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const db = await read(indexedDB.open(name));
    try {
      const tx = db.transaction(["outbox", "records", "syncState"]);
      const [count, row, state, sync] = await Promise.all([
        read(tx.objectStore("outbox").count()),
        read(tx.objectStore("records").get(["projects", "p1"])),
        read(tx.objectStore("syncState").get("projects")),
        syncedSince === undefined
          ? undefined
          : read(tx.objectStore("syncState").get("$sync")),
      ]);
      return (
        count === pending &&
        row?.document?.name === ready &&
        state?.hydrated &&
        (syncedSince === undefined || sync?.lastSyncedAt >= syncedSince)
      );
    } finally {
      db.close();
    }
  }
  async function waitForReplica(expected) {
    const deadline = Date.now() + 15_000;
    while (!(await page.evaluate(replicaHas, expected))) {
      if (Date.now() >= deadline)
        throw new Error(
          `Replica did not settle after ${received.length} push attempts`,
        );
      await delay(100);
    }
  }
  const row = (value, tab = page) =>
    tab.locator("table").getByText(value, { exact: true }).first();
  // Measure in the browser at the first animation frame with visible
  // content. Playwright's locator polling can otherwise add hundreds of ms.
  const edited = "Offline edit survived";
  await page.addInitScript(
    ({ initial, edited }) => {
      if (window.top !== window) return;
      const visible = (el) =>
        el.getClientRects().length > 0 &&
        getComputedStyle(el).visibility !== "hidden";
      const hasRow = (name) =>
        [...document.querySelectorAll("table td")].some(
          (cell) => cell.textContent.includes(name) && visible(cell),
        );
      const measure = (name, ready) => {
        const start = name === "first-row" ? 0 : performance.now();
        const check = () => {
          if (ready())
            performance.measure(name, { start, end: performance.now() });
          else if (performance.now() - start < 15_000)
            requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      };
      measure("first-row", () => hasRow(initial) || hasRow(edited));
      document.addEventListener(
        "click",
        (event) => {
          const cell = event.target.closest("td");
          const button = event.target.closest("button")?.textContent ?? "";
          if (cell?.textContent.includes(initial)) {
            const detail = () =>
              [...document.querySelectorAll('[role="dialog"] button')].some(
                (el) =>
                  /^(Editar|Edit)$/.test(el.textContent.trim()) && visible(el),
              );
            measure(
              "feedback",
              () =>
                detail() ||
                [...document.querySelectorAll('[role="status"]')].some(
                  (el) =>
                    el.textContent.includes("Cargando registros") &&
                    visible(el),
                ),
            );
            measure("detail", detail);
          } else if (/^(Editar|Edit)$/.test(button.trim())) {
            measure("editor", () =>
              [...document.querySelectorAll("input")].some(
                (el) => el.value === initial && visible(el),
              ),
            );
          } else if (/Guardar registro|Save record/.test(button)) {
            measure("save", () => hasRow(edited));
            measure(
              "save-complete",
              () =>
                hasRow(edited) &&
                ![...document.querySelectorAll("input")].some(
                  (el) => el.value === edited && visible(el),
                ),
            );
          }
        },
        true,
      );
    },
    { initial: record.name, edited },
  );
  const duration = async (name) => {
    const metric = await page.waitForFunction(
      (key) => performance.getEntriesByName(key, "measure")[0]?.duration,
      name,
    );
    return Math.round(await metric.jsonValue());
  };
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await row(record.name).waitFor();
  const firstRowMs = await duration("first-row");
  assert.ok(releasePhoto, "Expected a profile photo request");
  if (photoDelay !== undefined) {
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify({
        engine: engine.name(),
        photoDelayMs: Number(photoDelay),
        firstRowMs,
      }),
    );
    return;
  }
  if (apiDelay === undefined) releasePhoto();
  await page.waitForFunction(
    () => navigator.serviceWorker.controller?.state === "activated",
  );
  await waitForReplica({ pending: 0, ready: record.name });
  if (panels) {
    const result = await panels.check(page, row(record.name));
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify({ engine: engine.name(), firstRowMs, ...result }),
    );
    return;
  }
  if (apiDelay !== undefined) {
    const counts = () => ({
      identity: requests.get("/v1/identity/me") ?? 0,
      manifest: requests.get(apiPath + "/local-sync/manifest") ?? 0,
      list: requests.get(apiPath + "/records/projects") ?? 0,
    });
    // Include follow-up requests without adding the observation period
    // to either time to first row. Older builds can repeat these reads.
    await delay(350);
    const cold = counts();
    assert.ok(
      cold.identity && cold.manifest,
      "First visit skipped verification",
    );
    const bootstrap = page.waitForResponse(
      (response) => new URL(response.url()).pathname === apiPath + "/bootstrap",
    );
    requests.clear();
    const started = Date.now();
    await page.reload({ waitUntil: "domcontentloaded" });
    await row(record.name).waitFor();
    const warmRowMs = await duration("first-row");
    await bootstrap;
    await waitForReplica({
      pending: 0,
      ready: record.name,
      syncedSince: started,
    });
    // Observe the initial automatic wake-up outside the measured frame.
    await delay(350);
    assert.deepEqual(errors, []);
    const warm = counts();
    assert.ok(warm.identity && warm.manifest, "Reopen skipped verification");
    console.log(
      JSON.stringify({
        engine: engine.name(),
        apiDelayMs: Number(apiDelay),
        bootstrapDelayMs:
          bootstrapDelay === undefined ? undefined : Number(bootstrapDelay),
        firstRowMs,
        cold,
        warmRowMs,
        warm,
      }),
    );
    return;
  }
  if (values.upgrade) {
    const previous = await page.evaluate(() => {
      window.addEventListener("beforeunload", () => {
        sessionStorage.setItem(
          "worker-at-reload",
          navigator.serviceWorker.controller?.state ?? "missing",
        );
      });
      return performance.timeOrigin;
    });
    serveUpdate = true;
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      await registration.update();
    });
    await page.waitForFunction(
      (start) => performance.timeOrigin !== start,
      previous,
    );
    await row(record.name).waitFor();
    assert.deepEqual(
      await page.evaluate(() => [
        sessionStorage.getItem("worker-at-reload"),
        navigator.serviceWorker.controller?.state,
      ]),
      ["activated", "activated"],
      "The update reloaded before worker activation completed",
    );
    await waitForReplica({ pending: 0, ready: record.name });
  }
  const peer = twoTabs ? await ctx.newPage() : undefined;
  if (peer) {
    peer.setDefaultTimeout(15_000);
    peer.on("pageerror", (error) => errors.push(error.message));
    await peer.goto(url, { waitUntil: "domcontentloaded" });
    await row(record.name, peer).waitFor();
    await page.bringToFront();
  }
  await disconnect(true);
  if (fullPage) {
    await page.reload({ waitUntil: "domcontentloaded" });
    await row(record.name).waitFor();
  }
  await row(record.name).click();
  const edit = page.getByRole("button", { name: /^(Editar|Edit)$/ }).first();
  await edit.waitFor();
  const offlineFeedbackMs = await duration("feedback");
  const offlineDetailMs = await duration("detail");
  await edit.click();
  const offlineEditorMs = await duration("editor");
  if (fullPage) {
    assert.match(page.url(), /view=edit/);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByLabel("Nombre", { exact: true }).first().waitFor();
  }
  const input = page.getByLabel("Nombre", { exact: true }).first();
  const save = page.getByRole("button", {
    name: /Guardar registro|Save record/,
  });
  await input.fill(edited);
  if (recovery) {
    // Fail between the record write and the outbox insert. The real
    // IndexedDB transaction must roll back and the editor must retain input.
    await page.evaluate(() => {
      const proto = IDBObjectStore.prototype;
      const add = proto.add;
      proto.add = function (...args) {
        if (this.name === "outbox") {
          proto.add = add;
          throw new DOMException("Fixture storage full", "QuotaExceededError");
        }
        return add.apply(this, args);
      };
    });
    await save.click();
    await page
      .getByText(/Fixture storage full/)
      .first()
      .waitFor();
    assert.equal(await input.inputValue(), edited);
    assert.ok(
      await page.evaluate(replicaHas, { pending: 0, ready: record.name }),
    );
    assert.equal(await row(edited).count(), 0);
  }
  await save.click();
  await row(edited).waitFor();
  // A matching cell behind the dialog can be an optimistic preview. The
  // editor must only close once the row and operation are durable. Check
  // storage immediately at dismissal, without polling for a later commit.
  await input.waitFor({ state: "hidden" });
  assert.ok(await page.evaluate(replicaHas, { pending: 1, ready: edited }));
  // Recovery includes the user's second click and is not a timing sample.
  const offlineSaveToRowMs = recovery ? undefined : await duration("save");
  const offlineSaveToCloseMs = recovery
    ? undefined
    : await duration("save-complete");
  assert.equal(
    relationRequests,
    0,
    "A simple form requested relation definitions",
  );
  assert.equal(
    attachmentRequests,
    0,
    "The offline record requested attachments",
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await row(edited).waitFor();
  const offlineRowMs = await duration("first-row");
  const offlineText = await page.locator("body").innerText();
  assert.doesNotMatch(
    offlineText,
    /No pudimos cargar los espacios de trabajo|No pudimos cargar tu menú guardado|No se pudo consultar el seguimiento|No se pudo completar la sincronización/,
  );
  assert.ok(await page.evaluate(replicaHas, { pending: 1, ready: edited }));
  assert.equal(received.length, 0);
  if (peer) {
    await row(edited, peer).waitFor();
    assert.ok(await peer.evaluate(replicaHas, { pending: 1, ready: edited }));
  }
  const offlineRefreshFailures = refreshFailures;
  let syncedSince = await page.evaluate(() => Date.now());
  await disconnect(false);
  const finalName = useServer ? concurrentName : edited;
  if (recovery) {
    const attention = page
      .locator("summary")
      .filter({ hasText: "requieren atención" })
      .first();
    await attention.waitFor();
    await row(edited).waitFor();
    assert.equal(received.length, 1);
    await disconnect(true);
    await page.reload({ waitUntil: "domcontentloaded" });
    await row(edited).waitFor();
    if (new URL(page.url()).hash.includes("record=p1")) {
      const dialog = page.getByRole("dialog").first();
      await dialog.waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
    }
    await attention.click();
    await page
      .getByText(/A concurrent change occurred/)
      .first()
      .waitFor();
    await page
      .getByRole("button", {
        name: useServer ? "Usar versión del servidor" : "Conservar mis cambios",
        exact: true,
      })
      .click();
    await attention.waitFor({ state: "hidden" });
    await waitForReplica({ pending: useServer ? 0 : 1, ready: finalName });
    await row(finalName).waitFor();
    assert.equal(received.length, 1);
    syncedSince = await page.evaluate(() => Date.now());
    await disconnect(false);
  }
  // Accepting the server version clears the queue while offline. Wait for a
  // complete sync after reconnect before closing tabs or checking delivery.
  await waitForReplica({ pending: 0, ready: finalName, syncedSince });
  if (peer) {
    await row(finalName, peer).waitFor();
    assert.ok(
      await peer.evaluate(replicaHas, { pending: 0, ready: finalName }),
    );
    await peer.close();
  }
  assert.equal(maxConcurrentPushes, 1);
  assert.equal(received.length, useServer ? 1 : recovery ? 3 : 2);
  assert.ok(received[0].mutationId);
  assert.equal(received[0].baseVersion, 1);
  if (recovery === "local") {
    assert.equal(received[1].baseVersion, 2);
    assert.ok(received[1].mutationId);
    assert.notEqual(received[0].mutationId, received[1].mutationId);
  }
  if (!useServer) assert.deepEqual(received.at(-2), received.at(-1));
  assert.equal(record.name, finalName);
  await page.reload({ waitUntil: "domcontentloaded" });
  await row(finalName).waitFor();

  // A different URL is never proof that the same user can open another tenant.
  await disconnect(true);
  await page.goto(url.replace("tenantId=42", "tenantId=43"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page
    .getByText(/Conecta para verificar tu acceso/)
    .first()
    .waitFor();
  assert.equal(await page.locator("table tbody tr").count(), 0);

  // A fresh catalog denial also has to survive another disconnected restart.
  denyCatalog = true;
  await page.goto(url);
  await disconnect(false);
  await page.getByText("Workspace denied", { exact: true }).first().waitFor();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByText("Workspace denied", { exact: true }).first().waitFor();
  assert.equal(await page.locator("table tbody tr").count(), 0);
  await disconnect(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page
    .getByText(/Conecta para verificar tu acceso/)
    .first()
    .waitFor();
  assert.equal(await page.locator("table tbody tr").count(), 0);
  assert.deepEqual(errors, []);
  assert.equal(
    offlineCountRequests,
    0,
    "Requested a notification count while offline",
  );
  console.log(
    JSON.stringify({
      engine: engine.name(),
      fullPage,
      twoTabs,
      recovery,
      maxConcurrentPushes,
      firstRowMs,
      offlineFeedbackMs,
      offlineDetailMs,
      offlineEditorMs,
      offlineSaveToRowMs,
      offlineSaveToCloseMs,
      offlineRowMs,
      offlineRefreshFailures,
      offlineCountRequests,
      pushes: received.length,
      verifiedReplay: !useServer,
      verifiedDenial: true,
    }),
  );
}
try {
  await check();
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
