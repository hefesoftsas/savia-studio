// Run the actual publisher against an in-memory control plane. No subprocesses,
// provider tokens or network access are needed to simulate either release.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { previewWorkerStartupOptions } from "../infra/pulumi/runtime-artifact.mjs";
import {
  checkHealth,
  deploymentTarget,
  deployStandalone,
} from "./publish-self-service-cloudflare.mjs";
import { packageRepositoryId, wrangler } from "./self-service-workers.mjs";

const { Miniflare, convertV4MiniflareOptions, Log, LogLevel } = createRequire(
  new URL("../apps/api/package.json", import.meta.url),
)("miniflare");

async function exerciseStorage(origin, configs, secrets, names, migrations) {
  const workers = [];
  for (const [name, { config, path }] of configs) {
    const directory = dirname(path);
    const source = await previewWorkerStartupOptions(directory, config);
    // Only the gateway has assets. Keep files out of the JS module inventory.
    source.modules = source.modules.filter(
      (m) => !m.path.startsWith(join(directory, "assets") + "/"),
    );
    const bindings = (list, key) =>
      Object.fromEntries((list ?? []).map((b) => [b.binding, b[key]]));
    const worker = {
      ...source,
      bindings: { ...config.vars, ...secrets.get(name) },
      serviceBindings: bindings(config.services, "service"),
      d1Databases: bindings(config.d1_databases, "database_id"),
      r2Buckets: bindings(config.r2_buckets, "bucket_name"),
      durableObjects: Object.fromEntries(
        (config.durable_objects?.bindings ?? []).map((b) => [
          b.name,
          { className: b.class_name, useSQLite: true },
        ]),
      ),
      outboundService: () => new Response("Offline", { status: 503 }),
    };
    if (config.version_metadata)
      worker.versionMetadata = config.version_metadata.binding;
    if (config.assets)
      worker.assets = {
        directory: join(directory, "assets"),
        binding: config.assets.binding,
        run_worker_first: config.assets.run_worker_first,
        routerConfig: { has_user_worker: true },
        assetConfig: { not_found_handling: config.assets.not_found_handling },
      };
    if (name === names.workers.gateway) workers.unshift(worker);
    else workers.push(worker);
  }
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port: 0,
      workers,
      log: new Log(LogLevel.NONE),
    }),
  );
  try {
    await runtime.ready;
    const db = await runtime.getD1Database("DB", names.workers.api);
    const files = (await readdir(migrations))
      .filter((name) => name.endsWith(".sql"))
      .sort();
    assert(files.length > 0);
    for (const file of files) {
      const sql = await readFile(join(migrations, file), "utf8");
      for (const part of sql.split("--> statement-breakpoint")) {
        const statement = part
          .replace(/^--.*$/gm, "")
          .replace(/\s+/g, " ")
          .trim();
        if (statement) await db.exec(statement);
      }
    }
    console.log("Applied " + files.length + " frozen migrations to local D1.");
    const bucket = await runtime.getR2Bucket("DOCUMENTS", names.workers.api);
    await bucket.put("smoke-test", "independent");
    assert.equal(await (await bucket.get("smoke-test")).text(), "independent");
    const page = await runtime.dispatchFetch(origin + "/");
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<html\b/i);
    await checkHealth(origin, {
      request: (url, options) => runtime.dispatchFetch(url, options),
      sleep: async () => {},
    });
    console.log(
      "Local R2, gateway, application health and anonymous session passed.",
    );
  } finally {
    await runtime.dispose();
  }
}

async function smoke(directory) {
  const env = {
    GITHUB_SHA: process.env.GITHUB_SHA,
    GITHUB_REF: "refs/heads/main",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REPOSITORY: "example-owner/isolated-app",
    GITHUB_REPOSITORY_ID: packageRepositoryId(process.env),
    SELF_SERVICE_MODE: "deploy",
    SELF_SERVICE_CLOUDFLARE_ENABLED: "true",
    PULUMI_ORG: "example-owner",
    CLOUDFLARE_ACCOUNT_ID: "b".repeat(32),
    CLOUDFLARE_API_TOKEN: randomUUID(),
    PULUMI_ACCESS_TOKEN: randomUUID(),
    BETTER_AUTH_BOOTSTRAP_PASSWORD: randomUUID(),
  };
  const { names, stack, accountId, repositoryId, slug } = deploymentTarget(env);
  const ids = () => randomUUID().replaceAll("-", "");
  const installation = {
    accountId,
    repositoryId,
    slug,
    documentsBucketName: names.bucket,
    authD1Id: randomUUID(),
    domainD1Id: randomUUID(),
    workers: Object.values(names.workers).map((name) => ({
      name,
      cloudId: ids(),
    })),
  };
  const work = await mkdtemp(join(tmpdir(), "savia-publisher-test-"));
  const secrets = new Map();
  let existing = false;
  try {
    for (const first of [true, false]) {
      const extracted = join(work, first ? "initial" : "upgrade");
      await cp(directory, extracted, { recursive: true });
      const configs = new Map();
      let migrations,
        plan,
        secretWrites = 0,
        placeholders = 0;
      const origin = await deployStandalone(extracted, {
        env,
        createClient: () => ({
          api: async (path) => {
            if (path === "/workers/subdomain") return { subdomain: "example" };
            for (const { name, cloudId } of installation.workers) {
              if (path === "/workers/workers/" + cloudId)
                return {
                  id: cloudId,
                  name,
                  deployed_on: first ? null : "already-live",
                };
              if (path === "/workers/scripts/" + name + "/settings")
                return {
                  bindings: Object.keys(secrets.get(name) ?? {}).map((key) => ({
                    type: "secret_text",
                    name: key,
                  })),
                };
            }
            throw new Error("Unexpected control plane request");
          },
        }),
        run: async (command, args, options) => {
          const child = options.env;
          assert(!child.BETTER_AUTH_BOOTSTRAP_PASSWORD);
          assert(
            !args.some((arg) =>
              Object.values(env)
                .filter((v) => v.length === 36)
                .some((value) => arg.includes(value)),
            ),
          );
          assert(child.CLOUDFLARE_API_TOKEN === env.CLOUDFLARE_API_TOKEN);
          if (command === "pulumi") {
            assert(child.PULUMI_ACCESS_TOKEN === env.PULUMI_ACCESS_TOKEN);
            if (args[0] !== "login") assert(args.includes(stack));
            if (args[0] === "preview")
              plan = args[args.indexOf("--save-plan") + 1];
            if (args[0] === "up") {
              assert(plan && args[args.indexOf("--plan") + 1] === plan);
              existing = true;
            }
            return { stdout: JSON.stringify(existing ? { installation } : {}) };
          }
          assert(!child.PULUMI_ACCESS_TOKEN);
          if (command === "node") {
            assert.equal(child.CLOUDFLARE_DATABASE_ID, installation.domainD1Id);
            assert(args[0].endsWith("/apply-d1-migrations.mjs"));
            migrations = args[args.indexOf("--migrations-dir") + 1];
            return;
          }
          assert.equal(command, wrangler);
          const path = args[args.indexOf("--config") + 1];
          const config = JSON.parse(await readFile(path, "utf8"));
          assert(Object.values(names.workers).includes(config.name));
          if (args[0] === "secret") {
            assert(first && migrations && args[1] === "bulk");
            secretWrites++;
            secrets.set(config.name, JSON.parse(options.input));
          } else {
            assert.equal(args[0], "deploy");
            if (config.vars?.SAVIA_RUNTIME_BOOTSTRAP) {
              assert(first && !config.workers_dev);
              placeholders++;
            } else configs.set(config.name, { path, config });
          }
        },
        health: async (url) => {
          assert.equal(configs.size, 7);
          assert.equal([...configs.keys()].at(-1), names.workers.gateway);
          assert.equal(placeholders, first ? 7 : 0);
          assert.equal(secretWrites, first ? 5 : 0);
          assert(
            secrets.get(names.workers.auth).BETTER_AUTH_BOOTSTRAP_PASSWORD ===
              env.BETTER_AUTH_BOOTSTRAP_PASSWORD,
          );
          if (first)
            await exerciseStorage(url, configs, secrets, names, migrations);
        },
        phase: () => {},
      });
      assert.equal(
        origin,
        "https://" + names.workers.gateway + ".example.workers.dev",
      );
      console.log(
        first
          ? "Simulated first publication passed."
          : "Simulated upgrade preserved all existing Worker secrets.",
      );
    }
  } finally {
    await rm(work, { force: true, recursive: true });
  }
}

if (!process.argv[2]) throw new Error("Provide a verified archive directory");
await smoke(resolve(process.argv[2]));
