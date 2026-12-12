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

// Export the immutable host declarations, without bundling the admin application.
export function packPersonalPlugins(outputDir) {
  const db = new DatabaseSync(":memory:");
  const stage = mkdtempSync(join(tmpdir(), "savia-host-screens-"));
  try {
    db.exec(personalMigration.split("--> statement-breakpoint")[0]);
    mkdirSync(outputDir, { recursive: true });
    mkdirSync(join(stage, "dist"));
    return db
      .prepare("SELECT * FROM personal_screen_defaults")
      .all()
      .map((row) => {
        const files = {
          "savia-extension.json": row.manifest,
          "store.json": row.store_json,
          "dist/plugin.js": row.entry_js,
        };
        for (const [name, content] of Object.entries(files)) {
          const path = join(stage, name);
          writeFileSync(path, content);
          chmodSync(path, 0o644);
          utimesSync(path, 315532800, 315532800);
        }
        const bytes = execFileSync(
          "zip",
          ["-q", "-X", "-0", "-", ...Object.keys(files)],
          { cwd: stage, env: { ...process.env, TZ: "UTC" } },
        );
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        const path = join(outputDir, `${row.id}-${row.version}.store.zip`);
        if (sha256 !== row.sha256 || bytes.length !== row.size_bytes)
          throw new Error(
            `Store snapshot mismatch for ${row.id}: ${sha256} ${bytes.length}`,
          );
        writeFileSync(path, bytes);
        return path;
      });
  } finally {
    db.close();
    rmSync(stage, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  for (const path of packPersonalPlugins(
    resolve(import.meta.dirname, "../dist/plugin-store"),
  ))
    console.log(path);
}
