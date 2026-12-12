import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  packPersonalPlugins,
  personalMigration,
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
