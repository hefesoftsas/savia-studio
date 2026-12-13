// Exercise both database creation orders with two tabs and no external requests.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./measure-navigation.mjs";

const admin = new URL("../../apps/admin/", import.meta.url);
const { build } = createRequire(new URL("package.json", admin))("esbuild");
async function bundle(entry, globalName) {
  const result = await build({
    absWorkingDir: fileURLToPath(admin),
    entryPoints: [entry],
    globalName,
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
  });
  return result.outputFiles[0].text;
}
const legacy = await bundle("dexie", "legacyDexie");
const current = await bundle("src/local-data/session.ts", "sessionCache");
const engines = await loadPlaywright();
const url = "http://127.0.0.1:15186/session-probe";
for (const engine of ["chromium", "webkit"]) {
  const browser = await engines[engine].launch();
  try {
    for (const legacyFirst of [true, false]) {
      const context = await browser.newContext({ serviceWorkers: "block" });
      try {
        await context.route("**/*", (route) =>
          route.request().url() === url
            ? route.fulfill({
                contentType: "text/html",
                body: "<!doctype html><title>Session test</title>",
              })
            : route.abort(),
        );
        const oldTab = await context.newPage();
        const newTab = await context.newPage();
        await Promise.all([oldTab.goto(url), newTab.goto(url)]);
        await oldTab.addScriptTag({ content: legacy });
        await newTab.addScriptTag({ content: current });
        const errors = [];
        for (const page of [oldTab, newTab])
          page.on("pageerror", (e) => errors.push(e.message));
        if (!legacyFirst) {
          await newTab.evaluate(() =>
            sessionCache.writeWorkspaceMetadata("test:catalog", ["contacts"]),
          );
        }
        const version = await oldTab.evaluate(async () => {
          const db = (window.previous = new legacyDexie.default(
            "savia-workspaces",
          ));
          db.version(1).stores({ profiles: "environment", metadata: "key" });
          await db.open();
          await db.table("profiles").put({
            environment: "test",
            identity: { id: "fixture" },
            permissions: { memberships: [] },
            expiresAt: Date.now() + 60_000,
            revocationId: "initial",
          });
          return db.backendDB().version;
        });
        assert.equal(version, 10);
        if (!legacyFirst)
          assert.deepEqual(
            await oldTab.evaluate(
              async () =>
                (await previous.table("metadata").get("test:catalog"))?.value,
            ),
            ["contacts"],
          );
        const identity = await newTab.evaluate(async () => {
          const offline = async () => {
            throw new TypeError("Failed to fetch");
          };
          window.session = sessionCache.createLocalSession(
            { getIdentity: offline, checkSession: offline },
            "test",
          );
          return (await session.getIdentity()).id;
        });
        assert.equal(identity, "fixture");
        await oldTab.evaluate(() =>
          previous
            .table("profiles")
            .put({ environment: "test", revocationId: "other-tab" }),
        );
        assert.equal(
          await newTab.evaluate(() =>
            session.getIdentity().then(
              () => false,
              (e) => e.message.includes("Conecta para verificar"),
            ),
          ),
          true,
        );
        await newTab.evaluate(() =>
          sessionCache.clearSessionCache("test", "initial"),
        );
        assert.equal(
          await oldTab.evaluate(
            async () =>
              (await previous.table("profiles").get("test")).revocationId,
          ),
          "other-tab",
        );
        await newTab.evaluate(() =>
          sessionCache.clearSessionCache("test", "other-tab"),
        );
        const marker = await oldTab.evaluate(() =>
          previous.table("profiles").get("test"),
        );
        assert.deepEqual(Object.keys(marker).sort(), [
          "environment",
          "revocationId",
        ]);
        assert.notEqual(marker.revocationId, "other-tab");
        assert.deepEqual(errors, []);
        console.log(
          engine,
          legacyFirst ? "existing database" : "new database",
          "passed",
        );
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}
