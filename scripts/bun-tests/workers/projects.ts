import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = resolve(
  fileURLToPath(new URL("../../../", import.meta.url)),
);

export const projects = {
  api: {
    dir: "apps/api",
    config: "wrangler.jsonc",
    entry: "scripts/bun-tests/workers/entry.ts",
  },
  "api-backup": {
    dir: "apps/api",
    config: "wrangler.backup-gate-test.jsonc",
    entry: "scripts/bun-tests/workers/entry.ts",
  },
  auth: { dir: "apps/auth", config: "wrangler.jsonc" },
  "connector-gateway": {
    dir: "apps/connector-gateway",
    config: "wrangler.jsonc",
  },
  "plugin-registry": { dir: "apps/plugin-registry", config: "wrangler.jsonc" },
  "flows-api": {
    dir: "apps/flows/api",
    config: "wrangler.test.jsonc",
    entry: "scripts/bun-tests/workers/flows-entry.ts",
  },
} as const;

export type Project = keyof typeof projects;

export function projectConfig(project: Project) {
  const spec = projects[project];
  const dir = resolve(root, spec.dir);
  const config = Bun.JSONC.parse(
    readFileSync(resolve(dir, spec.config), "utf8"),
  );
  return { ...spec, dir, config };
}

export function migrationDirectory(dir: string, config: any) {
  const migration = config.d1_databases?.find(
    (db: any) => db.migrations_dir,
  )?.migrations_dir;
  return migration ? resolve(dir, migration) : undefined;
}
