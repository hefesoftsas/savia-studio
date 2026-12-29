import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { localD1 } from "../../../scripts/bun-tests/workers/d1-client";

// Run the same SQL and storage operations inside workerd, without a synchronous
// proxy round trip for each prepare(), bind() and property read.
const config = Bun.JSONC.parse(
  readFileSync(resolve(import.meta.dir, "../wrangler.jsonc"), "utf8"),
);
const supported = new Set([
  "$schema",
  "name",
  "main",
  "compatibility_date",
  "compatibility_flags",
  "vars",
  "d1_databases",
  "r2_buckets",
]);
const unsupported = Object.keys(config).filter((key) => !supported.has(key));
if (
  unsupported.length ||
  config.d1_databases?.length !== 1 ||
  config.d1_databases[0].binding !== "DB" ||
  !config.d1_databases[0].database_id ||
  config.r2_buckets?.length !== 1 ||
  config.r2_buckets[0].binding !== "FILES" ||
  !config.r2_buckets[0].bucket_name ||
  config.d1_databases[0].remote ||
  config.r2_buckets[0].remote
)
  throw new Error(
    "Update the isolated Studio test bindings to match wrangler.jsonc",
  );

const build = await Bun.build({
  entrypoints: [
    resolve(
      import.meta.dir,
      "../../../scripts/bun-tests/workers/bridge-entry.ts",
    ),
  ],
  target: "browser",
  format: "esm",
  external: ["cloudflare:workers"],
});
if (!build.success)
  throw new AggregateError(build.logs, "Cannot bundle the Studio test Worker");
const script = await build.outputs[0].text();

export type StudioTestPlatform = Awaited<
  ReturnType<typeof createStudioPlatform>
>;

export async function createStudioPlatform() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port: 0,
      modules: true,
      script,
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags ?? [],
      cf: false,
      bindings: config.vars,
      d1Databases: { DB: config.d1_databases[0].database_id },
      r2Buckets: { FILES: config.r2_buckets[0].bucket_name },
    }),
  );
  try {
    const url = await mf.ready;
    const bucket = await mf.getR2Bucket("FILES");
    return {
      env: {
        ...config.vars,
        DB: localD1(url.href, "DB") as unknown as D1Database,
        FILES: bucket as unknown as R2Bucket,
        POC_LOCAL: config.vars.POC_LOCAL as string,
      },
      dispose: () => mf.dispose(),
    };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}
