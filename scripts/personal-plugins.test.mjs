import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  packWorkspaceModules,
  packPersonalPlugins,
  personalMigration,
  workspaceReleases,
} from "./pack-personal-plugins.mjs";
import { DatabaseSync } from "node:sqlite";

test("packs all four personal screens without granting sandbox capabilities", () => {
  const outputDir = mkdtempSync(join(tmpdir(), "savia-personal-plugins-"));
  try {
    const artifacts = packPersonalPlugins(outputDir);
    assert.equal(artifacts.length, 4);
    for (const route of [
      "pages",
      "my-day",
      "bookings",
      "companion-recordings",
    ]) {
      const id = `custom.personal-${route}`;
      const artifactPath = join(outputDir, `${id}-1.0.0.store.zip`);
      assert.ok(artifacts.includes(artifactPath));
      const manifest = JSON.parse(
        execFileSync("unzip", ["-p", artifactPath, "savia-extension.json"], {
          encoding: "utf8",
        }),
      );
      assert.equal(manifest.id, id);
      assert.deepEqual(Object.keys(manifest.labels).sort(), ["en", "es", "pt"]);
      assert.deepEqual(Object.keys(manifest.descriptions).sort(), [
        "en",
        "es",
        "pt",
      ]);

      const store = JSON.parse(
        execFileSync("unzip", ["-p", artifactPath, "store.json"], {
          encoding: "utf8",
        }),
      );
      assert.equal(store.format, "savia.store");
      assert.equal(store.formatVersion, 1);
      assert.equal(store.personalScreen, route);
      assert.deepEqual(store.actions ?? [], []);
      assert.deepEqual(store.connectors ?? [], []);
      assert.deepEqual(store.screens ?? [], []);

      const bundle = execFileSync(
        "unzip",
        ["-p", artifactPath, "dist/plugin.js"],
        { encoding: "utf8" },
      );
      assert.match(bundle, /export\s*\{[^}]*render/s);
      assert.doesNotMatch(bundle, /savia\.(?:actions|collections|connections)/);
    }
  } finally {
    rmSync(outputDir, { recursive: true, force: true });
  }
});

test("provisions existing and future commercial workspaces without overriding disabled installations", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE tenants (id INTEGER PRIMARY KEY, kind TEXT, purge_token TEXT);
      CREATE TABLE plugin_store_artifacts (tenant_id TEXT,id TEXT,version TEXT,manifest TEXT,store_json TEXT,entry_js TEXT,sha256 TEXT,size_bytes INTEGER,PRIMARY KEY(tenant_id,id,version));
      CREATE TABLE studio_extension_installations (tenant_id TEXT,id TEXT,version TEXT,manifest TEXT,enabled INTEGER,PRIMARY KEY(tenant_id,id));
      INSERT INTO tenants VALUES(0,'platform',null),(1,'commercial',null),(2,'commercial','deleting');
      INSERT INTO studio_extension_installations VALUES('tenant:1','custom.personal-pages','2.0.0','{}',0);
    `);
    db.exec(personalMigration);
    db.exec("INSERT INTO tenants VALUES(3,'commercial',null)");
    const installed = db
      .prepare(
        "SELECT tenant_id, SUM(enabled) AS active FROM studio_extension_installations GROUP BY tenant_id ORDER BY tenant_id",
      )
      .all();
    assert.deepEqual(
      installed.map(({ tenant_id, active }) => [tenant_id, active]),
      [
        ["tenant:1", 3],
        ["tenant:3", 4],
      ],
    );
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM plugin_store_artifacts").get().n,
      8,
    );
    db.exec("DELETE FROM tenants WHERE id=3");
    for (const table of [
      "studio_extension_installations",
      "plugin_store_artifacts",
    ]) {
      assert.equal(
        db
          .prepare(
            `SELECT count(*) AS n FROM ${table} WHERE tenant_id='tenant:3'`,
          )
          .get().n,
        0,
      );
    }
  } finally {
    db.close();
  }
});

test("publishes independently built screen modules only with the operator-approved digest", async (t) => {
  const { createHash } = await import("node:crypto");
  const { readFileSync, writeFileSync } = await import("node:fs");
  const { installWorkspaceModule } =
    await import("./install-workspace-module.mjs");
  const { packWorkspaceModules } = await import("./pack-personal-plugins.mjs");
  const dir = mkdtempSync(join(tmpdir(), "savia-workspace-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const paths = await packWorkspaceModules(dir);
  assert.equal(paths.length, 5);
  for (const path of paths) {
    const digest = createHash("sha256")
      .update(readFileSync(path))
      .digest("hex");
    assert.throws(
      () => installWorkspaceModule(path, "0".repeat(64), dir),
      /not approved/,
    );
    const release = installWorkspaceModule(path, digest, dir);
    assert.equal(installWorkspaceModule(path, digest, dir), release);
    const manifest = JSON.parse(
      readFileSync(join(release, "manifest.json"), "utf8"),
    );
    assert.equal(manifest.version, "2.1.0");
    assert.ok(manifest.assets.some((file) => file.name === "screen.js"));
    for (const asset of manifest.assets)
      assert.equal(
        createHash("sha256")
          .update(readFileSync(join(release, asset.name)))
          .digest("hex"),
        asset.sha256,
      );
    writeFileSync(join(release, "screen.js"), "changed");
    assert.throws(
      () => installWorkspaceModule(path, digest, dir),
      /different content/,
    );
  }
});

test("validates each workspace module independently and keeps the release catalog 1:1", async (t) => {
  const { readFileSync } = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  const { modules, shared, buildPersonalModule } =
    await import("../apps/admin/scripts/personal-modules.mjs");
  const dir = mkdtempSync(join(tmpdir(), "savia-personal-prepublish-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const defaultRows = workspaceReleases();
  assert.equal(defaultRows.length, Object.keys(modules).length);
  assert.deepEqual(
    defaultRows.map((row) => JSON.parse(row.store_json).personalScreen).sort(),
    Object.keys(modules).sort(),
  );
  assert(
    defaultRows.every((row) => {
      const screen = JSON.parse(row.store_json).personalScreen;
      return (
        row.id === `custom.personal-${screen}` &&
        row.version === modules[screen].version
      );
    }),
    "database releases must match each module ID and version",
  );

  const expectedEntryInputs = {
    bookings: "src/features/bookings/booking-route.tsx",
    "companion-recordings": "src/features/companion/recordings-page.tsx",
    "my-day": "src/features/personal-integrations/my-day-page.tsx",
    pages: "src/features/pages/pages-page.tsx",
    "office-suite": "src/features/office-suite/office-suite-page.tsx",
  };
  const usedHostImports = new Set();
  for (const screen of Object.keys(modules)) {
    const { manifest, files, inputs } = await buildPersonalModule(screen);
    assert.equal(manifest.id, `custom.personal-${screen}`);
    assert.equal(manifest.version, modules[screen].version);
    for (const imported of manifest.imports) usedHostImports.add(imported);
    assert.ok(files.length > 0, `${screen} must produce at least one asset`);
    assert.ok(
      inputs.includes(expectedEntryInputs[screen]),
      `${screen} build must include its host screen entry`,
    );
    assert.equal(
      manifest.assets.length,
      files.length,
      `${screen} manifest must list every built asset once`,
    );
    assert.deepEqual(
      manifest.assets.map(({ name }) => name).sort(),
      files.map(({ name }) => name).sort(),
    );

    const archive = (await packWorkspaceModules(dir, screen))[0];
    const packedManifest = JSON.parse(
      execFileSync("unzip", ["-p", archive, "workspace/manifest.json"], {
        encoding: "utf8",
      }),
    );
    const packedStore = JSON.parse(
      execFileSync("unzip", ["-p", archive, "store.json"], {
        encoding: "utf8",
      }),
    );
    assert.equal(packedStore.personalScreen, screen);
    assert.equal(packedManifest.id, manifest.id);
    assert.equal(packedManifest.version, manifest.version);
    assert.deepEqual(packedManifest.assets, manifest.assets);
    assert.doesNotMatch(
      packedManifest.imports.join("\n"),
      /react-dom|jsx-dev-runtime/,
    );
  }
  // Existing My Day and Bookings releases request the React Admin namespace
  // for their tooltips. Current localized controls must not pull it into boot.
  assert.equal(usedHostImports.has("ra-core"), false);
  const { buildWorkspaceModule } =
    await import("../apps/admin/scripts/build-workspace-module.mjs");
  const previous = await buildWorkspaceModule({
    entry: 'export { useTranslate } from "ra-core";',
    shared,
  });
  assert.deepEqual(previous.imports, ["ra-core"]);
  assert.deepEqual(
    [...usedHostImports, ...previous.imports].sort(),
    [...shared].sort(),
  );
});

test("upgrades only matched snapshots and retains explicit deletion, disablement and custom releases", async () => {
  const { readFileSync } = await import("node:fs");
  const upgrade = readFileSync(
    new URL(
      "../packages/db/migrations/0124_workspace_module_releases.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
 CREATE TABLE tenants(id INTEGER PRIMARY KEY,kind TEXT,purge_token TEXT);
 CREATE TABLE plugin_store_artifacts(tenant_id TEXT,id TEXT,version TEXT,manifest TEXT,store_json TEXT,entry_js TEXT,sha256 TEXT,size_bytes INTEGER,PRIMARY KEY(tenant_id,id,version));
 CREATE TABLE studio_extension_installations(tenant_id TEXT,id TEXT,version TEXT,manifest TEXT,enabled INTEGER,PRIMARY KEY(tenant_id,id));
 INSERT INTO tenants VALUES(1,'commercial',null),(2,'commercial',null);
 `);
    db.exec(personalMigration);
    db.exec(`
 UPDATE studio_extension_installations SET enabled=0 WHERE tenant_id='tenant:1' AND id='custom.personal-pages';
 DELETE FROM studio_extension_installations WHERE tenant_id='tenant:1' AND id='custom.personal-bookings';
 UPDATE plugin_store_artifacts SET sha256='different' WHERE tenant_id='tenant:1' AND id='custom.personal-companion-recordings';
 UPDATE studio_extension_installations SET version='3.0.0' WHERE tenant_id='tenant:1' AND id='custom.personal-my-day';
 `);
    db.exec(upgrade);
    const rows = (tenant) =>
      db
        .prepare(
          "SELECT id,version,enabled FROM studio_extension_installations WHERE tenant_id=? ORDER BY id",
        )
        .all(tenant)
        .map((r) => [r.id, r.version, r.enabled]);
    assert.deepEqual(rows("tenant:1"), [
      ["custom.personal-companion-recordings", "1.0.0", 1],
      ["custom.personal-my-day", "3.0.0", 1],
      ["custom.personal-pages", "2.0.0", 0],
    ]);
    db.exec("INSERT INTO tenants VALUES(3,'commercial',null)");
    assert.deepEqual(rows("tenant:2"), rows("tenant:3"));
    assert.equal(rows("tenant:2").length, 4);
    assert(
      rows("tenant:2").every(
        ([, version, enabled]) => version === "2.0.0" && enabled === 1,
      ),
    );
    db.exec("DELETE FROM tenants WHERE id IN (2,3)");
    assert.equal(
      db
        .prepare(
          "SELECT count(*) n FROM plugin_store_artifacts WHERE tenant_id IN ('tenant:2','tenant:3')",
        )
        .get().n,
      0,
    );
  } finally {
    db.close();
  }
});
