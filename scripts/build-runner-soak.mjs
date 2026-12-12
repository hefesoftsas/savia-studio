// Produce one standalone test executable for an offline Node 22.13+ container.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
const root = fileURLToPath(new URL("../", import.meta.url));
const { build } = createRequire(resolve(root, "apps/admin/package.json"))(
  "esbuild",
);
const directory = resolve(root, "packages/db/migrations");
const sql = readdirSync(directory)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(resolve(directory, name), "utf8"))
  .join("\n");
if (!process.argv[2])
  throw new Error("Specify an output file outside the repository.");
await build({
  entryPoints: [resolve(root, "scripts/runner-soak.mjs")],
  outfile: resolve(process.argv[2]),
  platform: "node",
  target: "node22",
  format: "esm",
  bundle: true,
  nodePaths: [resolve(root, "apps/api/node_modules")],
  banner: {
    js: 'import {createRequire as nodeRequire} from "node:module";const require=nodeRequire(import.meta.url);',
  },
  define: { SAVIA_TEST_MIGRATIONS: JSON.stringify(sql) },
});
