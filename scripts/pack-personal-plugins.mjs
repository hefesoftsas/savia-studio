import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export const personalMigration = readFileSync(
  new URL(
    "../packages/db/migrations/0123_personal_screen_plugins.sql",
    import.meta.url,
  ),
  "utf8",
);

function defaults() {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(personalMigration.split("--> statement-breakpoint")[0]);
    return db.prepare("SELECT * FROM personal_screen_defaults").all();
  } finally {
    db.close();
  }
}

function pack(outputDir, id, version, files, expected) {
  const stage = mkdtempSync(join(tmpdir(), "savia-screen-"));
  try {
    mkdirSync(outputDir, { recursive: true });
    mkdirSync(join(stage, "dist"));
    mkdirSync(join(stage, "workspace"));
    for (const [name, content] of Object.entries(files)) {
      const path = join(stage, name);
      if (Buffer.byteLength(content) > 2 * 1024 * 1024)
        throw new Error("Oversized module asset " + name);
      writeFileSync(path, content);
      chmodSync(path, 0o644);
      utimesSync(path, 315532800, 315532800);
    }
    const bytes = execFileSync(
      "zip",
      ["-q", "-X", "-0", "-", ...Object.keys(files)],
      {
        cwd: stage,
        env: { ...process.env, TZ: "UTC" },
        maxBuffer: 6 * 1024 * 1024,
      },
    );
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (
      expected &&
      (sha256 !== expected.sha256 || bytes.length !== expected.size_bytes)
    )
      throw new Error("Store snapshot mismatch for " + id);
    const path = join(outputDir, id + "-" + version + ".store.zip");
    writeFileSync(path, bytes);
    return path;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

// Keep the immutable historical ZIPs reproducible for existing installations.
export function packPersonalPlugins(outputDir) {
  return defaults().map((row) =>
    pack(
      outputDir,
      row.id,
      row.version,
      {
        "savia-extension.json": row.manifest,
        "store.json": row.store_json,
        "dist/plugin.js": row.entry_js,
      },
      row,
    ),
  );
}

export function workspaceReleases() {
  const db = new DatabaseSync(":memory:");
  try {
    const sql = readFileSync(
      new URL(
        "../packages/db/migrations/0133_personal_workspace_mobile_releases.sql",
        import.meta.url,
      ),
      "utf8",
    )
      .split("--> statement-breakpoint")
      .find((statement) =>
        statement.includes("CREATE VIEW workspace_module_release_v3("),
      );
    if (!sql) throw new Error("Missing workspace release snapshot");
    db.exec(sql);
    return db
      .prepare("SELECT * FROM workspace_module_release_v3 ORDER BY id")
      .all();
  } finally {
    db.close();
  }
}

export async function packWorkspaceModules(outputDir, only) {
  const { buildPersonalModule, modules } =
    await import("../apps/admin/scripts/personal-modules.mjs");
  if (only && !Object.hasOwn(modules, only))
    throw new Error("Unknown workspace module");
  const paths = [];
  for (const row of workspaceReleases()) {
    const key = JSON.parse(row.store_json).personalScreen;
    if (only && only !== key) continue;
    const { manifest, files } = await buildPersonalModule(key);
    if (manifest.id !== row.id)
      throw new Error("Workspace module identity mismatch");
    const extension = {
      ...JSON.parse(row.manifest),
      version: manifest.version,
    };
    // This entry stays inside the Store sandbox. The host independently resolves
    // executable modules from the operator-controlled release directory.
    const sandbox =
      "export function render(root){root.textContent=" +
      JSON.stringify(extension.label) +
      ";}\n";
    paths.push(
      pack(outputDir, row.id, manifest.version, {
        "savia-extension.json": JSON.stringify(extension),
        "store.json": row.store_json,
        "dist/plugin.js": sandbox,
        "workspace/manifest.json": JSON.stringify(manifest),
        ...Object.fromEntries(
          files.map((file) => ["workspace/" + file.name, file.contents]),
        ),
      }),
    );
  }
  return paths;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  for (const path of await packWorkspaceModules(
    resolve(import.meta.dirname, "../dist/plugin-store"),
    process.argv[2],
  ))
    console.log(path);
}
