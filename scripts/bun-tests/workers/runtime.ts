import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  projectConfig,
  migrationDirectory,
  root,
  type Project,
} from "./projects";
import { localD1 } from "./d1-client";

const requireApi = createRequire(resolve(root, "apps/api/package.json"));
const { Miniflare, convertV4MiniflareOptions } = requireApi(
  "miniflare",
) as typeof import("miniflare");

export type D1Migration = { name: string; queries: string[] };

function readMigrations(directory: string): D1Migration[] {
  // Wrangler's SQL splitter handles triggers, comments and quoted semicolons.
  const { unstable_splitSqlQuery } = requireApi("wrangler");
  return readdirSync(directory)
    .filter((name) => name.endsWith(".sql"))
    .sort((a, b) => parseInt(a) - parseInt(b))
    .map((name) => ({
      name,
      queries: unstable_splitSqlQuery(
        readFileSync(resolve(directory, name), "utf8"),
      ),
    }));
}

export async function applyD1Migrations(
  db: any,
  migrations: D1Migration[],
  table = "d1_migrations",
) {
  if (!db || typeof db.prepare !== "function" || typeof db.batch !== "function")
    throw new TypeError("Expected a D1 database");
  if (
    !Array.isArray(migrations) ||
    !migrations.every(
      (m) =>
        typeof m?.name === "string" &&
        Array.isArray(m.queries) &&
        m.queries.every((query) => typeof query === "string"),
    )
  )
    throw new TypeError("Expected D1 migrations");
  const name = '"' + table.replaceAll('"', '""') + '"';
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS ${name} (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE,
    applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
  )`,
    )
    .run();
  const applied = new Set(
    (await db.prepare(`SELECT name FROM ${name}`).all()).results.map(
      (r: any) => r.name,
    ),
  );
  for (const migration of migrations) {
    if (applied.has(migration.name)) continue;
    await db.batch([
      ...migration.queries.map((query) => db.prepare(query)),
      db.prepare(`INSERT INTO ${name} (name) VALUES (?)`).bind(migration.name),
    ]);
  }
}

export async function startWorkers(project: Project, bundle: string) {
  const { config, dir } = projectConfig(project);
  const directory = migrationDirectory(dir, config);
  const serviceBindings: Record<string, any> = {};
  for (const service of config.services ?? []) {
    serviceBindings[service.binding] = () =>
      Response.json({ error: "Not configured" }, { status: 503 });
  }
  if (project === "api") {
    serviceBindings.AUTH = () => Response.json({ user: null });
    serviceBindings.CONNECTOR_GATEWAY = () =>
      Response.json(
        { error: { code: "CONNECTOR_GATEWAY_UNAVAILABLE" } },
        { status: 503 },
      );
  }
  const durableObjects = Object.fromEntries(
    (config.durable_objects?.bindings ?? []).map((binding: any) => [
      binding.name,
      { className: binding.class_name, useSQLite: true },
    ]),
  );
  const named = (items: any[] | undefined, field: string) =>
    Object.fromEntries(
      (items ?? []).map((item) => [item.binding, item[field]]),
    );
  const options = {
    name: config.name,
    modules: true,
    script: readFileSync(bundle, "utf8"),
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: [
      ...new Set([
        ...(config.compatibility_flags ?? []),
        "nodejs_compat",
        "nodejs_compat_v2",
        "enable_nodejs_os_module",
        "enable_nodejs_http_modules",
      ]),
    ],
    bindings: {
      ...config.vars,
      ...(process.env.SAVIA_BUN_WORKERS_FILE?.endsWith(
        "/whatsapp-dispatcher.test.ts",
      )
        ? { SAVIA_TEST_FIXED_DATE: "true" }
        : {}),
      ...(project === "flows-api" && directory
        ? { TEST_MIGRATIONS: readMigrations(directory) }
        : {}),
    },
    d1Databases: named(config.d1_databases, "database_id"),
    r2Buckets: named(config.r2_buckets, "bucket_name"),
    kvNamespaces: named(config.kv_namespaces, "id"),
    durableObjects,
    serviceBindings,
    ...(config.workflows
      ? {
          workflows: Object.fromEntries(
            config.workflows.map((w: any) => [
              w.binding,
              { name: w.name, className: w.class_name },
            ]),
          ),
        }
      : {}),
    ...(config.ratelimits
      ? {
          ratelimits: Object.fromEntries(
            config.ratelimits.map((r: any) => [
              r.name,
              { namespace_id: r.namespace_id, simple: r.simple },
            ]),
          ),
        }
      : {}),
    ...(config.analytics_engine_datasets
      ? {
          analyticsEngineDatasets: Object.fromEntries(
            config.analytics_engine_datasets.map((item: any) => [
              item.binding,
              { dataset: item.dataset },
            ]),
          ),
        }
      : {}),
  };
  const dispatchers = new Map<
    string,
    { call(name: string, args: string): Promise<string> }
  >();
  let mfOptions: any = options;
  if (project === "flows-api") {
    // The same QuickJS service used by the previous Flows test pool.
    const requireExecutor = createRequire(
      resolve(root, "apps/hook-executor/package.json"),
    );
    const wasm = readFileSync(
      requireExecutor.resolve("@jitl/quickjs-wasmfile-release-sync/wasm"),
    );
    const executor = join(dirname(bundle), "executor.mjs");
    serviceBindings.CODE_EXECUTOR = {
      name: "savia-hook-executor",
      entrypoint: "FlowsExecutor",
    };
    const executorOptions = {
      name: "savia-hook-executor",
      compatibilityDate: "2026-08-06",
      compatibilityFlags: ["nodejs_compat"],
      modulesRoot: dirname(bundle),
      modules: [
        {
          type: "ESModule",
          path: executor,
          contents: readFileSync(executor, "utf8"),
        },
        {
          type: "CompiledWasm",
          path: join(dirname(bundle), "quickjs.wasm"),
          contents: wasm,
        },
      ],
      serviceBindings: {
        TOOL_DISPATCH: async (request: Request) => {
          const { token, name, args } = (await request.json()) as {
            token: string;
            name: string;
            args: string;
          };
          const dispatcher = dispatchers.get(token);
          if (!dispatcher)
            return new Response("Unknown test dispatcher", { status: 404 });
          return new Response(await dispatcher.call(name, args));
        },
      },
    };
    mfOptions = { workers: [options, executorOptions] };
  }
  const mf = new Miniflare(convertV4MiniflareOptions(mfOptions));
  try {
    const env = (await mf.getBindings()) as Record<string, any>;
    const localUrl = (await mf.ready).href;
    if (project === "flows-api") env.SAVIA_TEST_URL = localUrl;
    // Miniflare's remote proxy synthesizes a new function on every property
    // read. Keep a stable facade so spies can intercept calls while every
    // operation still executes against the actual workerd D1 database.
    for (const binding of config.d1_databases ?? []) {
      env[binding.binding] = localD1(localUrl, binding.binding);
    }
    if (project === "api-backup") {
      const namespace = env.BACKUP_GATE;
      env.BACKUP_GATE = new Proxy(namespace, {
        get(target, property) {
          if (property !== "get") return Reflect.get(target, property);
          return (...args: any[]) => {
            const stub = target.get(...args);
            return new Proxy(stub, {
              get(object, key) {
                if (key !== "fetch") return Reflect.get(object, key);
                return async (input: RequestInfo | URL, init?: RequestInit) => {
                  if (!(input instanceof Request))
                    return object.fetch(input, init);
                  const headers = Object.fromEntries(input.headers);
                  const body =
                    input.method === "GET" || input.method === "HEAD"
                      ? undefined
                      : await input.arrayBuffer();
                  return object.fetch(input.url, {
                    method: input.method,
                    headers,
                    body,
                  });
                };
              },
            });
          };
        },
      });
    }
    for (const binding of config.r2_buckets ?? []) {
      const remote = env[binding.binding];
      env[binding.binding] = Object.fromEntries(
        [
          "head",
          "get",
          "put",
          "delete",
          "list",
          "createMultipartUpload",
          "resumeMultipartUpload",
        ].map((method) => [
          method,
          (...args: any[]) => remote[method](...args),
        ]),
      );
      // Materialize the real R2 result before exposing a local stream. Bun
      // cannot transfer Miniflare's remote ReadableStream to its Response.
      env[binding.binding].get = async (...args: any[]) => {
        const object = await remote.get(...args);
        if (!object || typeof object.arrayBuffer !== "function") return object;
        const bytes = await object.arrayBuffer();
        const blob = new Blob([bytes], {
          type: object.httpMetadata?.contentType,
        });
        return {
          key: object.key,
          version: object.version,
          size: object.size,
          etag: object.etag,
          httpEtag: object.httpEtag,
          uploaded: object.uploaded,
          checksums: object.checksums,
          httpMetadata: object.httpMetadata,
          customMetadata: object.customMetadata,
          storageClass: object.storageClass,
          range: object.range,
          body: blob.stream(),
          bodyUsed: false,
          arrayBuffer: () => blob.arrayBuffer(),
          text: () => blob.text(),
          json: async () => JSON.parse(await blob.text()),
          blob: async () => blob,
          writeHttpMetadata: (headers: Headers) =>
            object.writeHttpMetadata(headers),
        };
      };
      // Workerd's R2 requires a known-length stream. Bun's File.stream() does
      // not retain that length across Miniflare's RPC boundary.
      env[binding.binding].put = async (
        key: string,
        value: unknown,
        ...options: any[]
      ) => {
        const body =
          value instanceof ReadableStream
            ? await new Response(value).arrayBuffer()
            : value;
        return remote.put(key, body, ...options);
      };
    }
    if (project === "flows-api") {
      const remote = await mf.getWorker("savia-hook-executor");
      env.CODE_EXECUTOR = {
        async execute(
          code: string,
          dispatcher: { call(name: string, args: string): Promise<string> },
          options: unknown,
        ) {
          const token = crypto.randomUUID();
          dispatchers.set(token, dispatcher);
          try {
            const response = await remote.fetch("https://executor.internal/", {
              method: "POST",
              body: JSON.stringify({ code, token, options }),
            });
            if (!response.ok) throw new Error("Test executor unavailable");
            return await response.json();
          } finally {
            dispatchers.delete(token);
          }
        },
      };
    }
    const namespaces = new Map(
      Object.keys(durableObjects).map((key) => [env[key], key]),
    );
    async function listDurableObjectIds(namespace: any) {
      const name = namespaces.get(namespace);
      if (!name) throw new Error("Unknown Durable Object namespace");
      return (await mf.listDurableObjectIds(name)).map((id: string) =>
        namespace.idFromString(id),
      );
    }
    return { env, mf, listDurableObjectIds };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}
