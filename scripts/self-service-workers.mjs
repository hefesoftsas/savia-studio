import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { strict as assert } from "node:assert";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { previewNames } from "./preview-environment.mjs";
import {
  workerConfig,
  execFileWithInput,
} from "../infra/pulumi/runtime-publisher-branch.mjs";
import { freezeRuntimeRelease } from "../infra/pulumi/runtime-artifact.mjs";
import {
  assertCredentialFreeConfig,
  prepareRuntimeArtifact,
  verifyRuntimeArtifact,
} from "../infra/pulumi/runtime-publisher.mjs";

export const root = fileURLToPath(new URL("../", import.meta.url));
const run = promisify(execFile);
const templateIds = Object.freeze({
  auth: "00000000-0000-4000-8000-000000000001",
  domain: "00000000-0000-4000-8000-000000000002",
});
export const wrangler = join(root, "apps/api/node_modules/.bin/wrangler");

// A verification archive always has a synthetic identity. The deploy job
// checks its real repository ID, so it cannot consume this archive.
export function packageRepositoryId(env) {
  return env.SAVIA_PACKAGE_MODE === "verify"
    ? "12345678901234567"
    : env.GITHUB_REPOSITORY_ID;
}

export function namesFor(repositoryId) {
  if (!/^[1-9]\d{0,17}$/.test(repositoryId ?? ""))
    throw new Error("A numeric GitHub repository ID is required");
  return previewNames("fork-" + repositoryId);
}

export function gatewayOrigin(names, subdomain) {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain ?? ""))
    throw new Error("Register your own workers.dev subdomain first");
  return "https://" + names.workers.gateway + "." + subdomain + ".workers.dev";
}

// Keep the gateway public. The six backends communicate via private bindings.
export function workerSet(
  names,
  ids = templateIds,
  subdomain = "unbound",
  assetsDir,
) {
  const origin = gatewayOrigin(names, subdomain);
  return Object.fromEntries(
    Object.keys(names.workers).map((role) => {
      const config = workerConfig(role, names, ids, origin, { assetsDir });
      config.workers_dev = role === "gateway";
      config.preview_urls = false;
      if (role === "gateway")
        config.vars = { CANONICAL_HOST: new URL(origin).hostname };
      if (role === "api")
        config.vars.SAVIA_MCP_URL = "https://savia-mcp.internal/mcp";
      assertCredentialFreeConfig(config);
      if (
        config.routes ||
        config.route ||
        config.account_id ||
        config.ai ||
        config.ai_search ||
        config.unsafe ||
        config.triggers ||
        config.services?.some(
          (b) => !Object.values(names.workers).includes(b.service),
        ) ||
        config.r2_buckets?.some((b) => b.bucket_name !== names.bucket) ||
        config.d1_databases?.some(
          (b) => !Object.values(ids).includes(b.database_id),
        )
      )
        throw new Error("Unexpected binding in independent installation");
      return [role, config];
    }),
  );
}

export function toolEnv(env, home) {
  return {
    PATH: env.PATH,
    HOME: home,
    CI: "true",
    WRANGLER_SEND_METRICS: "false",
    ...(env.PNPM_HOME ? { PNPM_HOME: env.PNPM_HOME } : {}),
  };
}

export async function buildStandalone({ repositoryId, sha, destination }) {
  const names = namesFor(repositoryId);
  const environment = "branch-" + names.slug;
  if (!/^[a-f0-9]{40}$/.test(sha))
    throw new Error("Expected an immutable Git commit");
  const work = await mkdtemp(join(tmpdir(), "savia-independent-build-"));
  try {
    const env = toolEnv(process.env, work);
    const admin = join(work, "assets");
    const owned = join(work, "public");
    const files = await run(
      "git",
      ["ls-files", "-z", "--", "apps/admin/public/"],
      { cwd: root, env },
    );
    for (const path of files.stdout.split("\0").filter(Boolean)) {
      const name = path.slice("apps/admin/public/".length);
      if (
        name.startsWith("downloads/") ||
        name.split("/").some((part) => part.startsWith("."))
      )
        continue;
      const from = join(root, path);
      if ((await realpath(from)) !== resolve(from))
        throw new Error("Linked public files are not allowed");
      const to = join(owned, name);
      await mkdir(resolve(to, ".."), { recursive: true });
      await copyFile(from, to);
    }
    console.log(
      "Building the public web application with local environment files disabled.",
    );
    await run("pnpm", ["--filter", "@savia/admin", "run", "build:assets"], {
      cwd: root,
      maxBuffer: 16 * 1024 * 1024,
      env: {
        ...env,
        NODE_OPTIONS: "--max-old-space-size=6144",
        SAVIA_ADMIN_IGNORE_ENV_FILES: "true",
        SAVIA_CI_FLOWS_ENABLED: "false",
        SAVIA_ADMIN_PUBLIC_DIR: owned,
        SAVIA_ADMIN_OUT_DIR: admin,
      },
    });
    const configs = [];
    for (const [role, config] of Object.entries(
      workerSet(names, templateIds, "unbound", admin),
    )) {
      const path = join(work, role + ".json");
      await writeFile(path, JSON.stringify(config), { mode: 0o600 });
      configs.push(path);
    }
    console.log(
      "Bundling seven Workers and checking startup locally in Workerd.",
    );
    const result = await freezeRuntimeRelease(
      {
        environment,
        configs,
        destination,
        sourceRevision: sha,
        domainMigrations: join(root, "packages/db/migrations"),
      },
      {
        runWrangler: (args) => {
          if (args[0] !== "deploy" || !args.includes("--dry-run"))
            throw new Error("Only local bundling is permitted");
          return execFileWithInput(wrangler, args, { cwd: root, env });
        },
      },
    );
    await inspectBuild({ repositoryId, sha, directory: destination });
    return result;
  } finally {
    await rm(work, { force: true, recursive: true });
  }
}

function frozenConfig(template, main) {
  if (!/^[a-zA-Z0-9_.-]+\.m?js$/.test(main) || main.includes(".."))
    throw new Error("Unsafe bundle name");
  return {
    ...template,
    main,
    no_bundle: true,
    find_additional_modules: true,
    ...(template.assets
      ? { assets: { ...template.assets, directory: "assets" } }
      : {}),
  };
}

// Validate exact outputs of the credential-free build, including every binding.
export async function inspectBuild({ repositoryId, sha, directory }) {
  const names = namesFor(repositoryId);
  const metadata = JSON.parse(
    await readFile(join(directory, "release-manifest.json"), "utf8"),
  );
  const artifact = await verifyRuntimeArtifact({
    artifactDirectory: directory,
    environment: "branch-" + names.slug,
    artifactDigest: metadata.artifactDigest,
    configDigest: metadata.configDigest,
  });
  assert.deepEqual(artifact.releaseSource, { version: 1, sourceRevision: sha });
  const templates = workerSet(names);
  const entries = Object.entries(templates).map(([role, c]) => [
    role,
    "workers/" + c.name + "/wrangler.json",
  ]);
  assert.deepEqual(
    artifact.configs.slice().sort(),
    entries.map(([, path]) => path).sort(),
  );
  const mains = {};
  for (const [role, path] of entries) {
    const config = JSON.parse(await readFile(join(directory, path), "utf8"));
    assert.deepEqual(config, frozenConfig(templates[role], config.main));
    mains[role] = config.main;
  }
  return { entries, mains };
}

// Rebind just the verified modules to the fork's own D1 IDs and hostname.
export async function bindBuild({
  repositoryId,
  sha,
  directory,
  ids,
  subdomain,
  destination,
}) {
  const names = namesFor(repositoryId);
  const { entries, mains } = await inspectBuild({
    repositoryId,
    sha,
    directory,
  });
  const templates = workerSet(names, ids, subdomain);
  const configs = {};
  for (const [role, path] of entries) {
    configs[path] = frozenConfig(templates[role], mains[role]);
    await rm(join(directory, path));
  }
  await rm(join(directory, "release-manifest.json"));
  return prepareRuntimeArtifact({
    environment: "branch-" + names.slug,
    release: { directory, configs },
    destination,
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const target = process.argv[2];
    if (!target) throw new Error("An output directory is required");
    await buildStandalone({
      repositoryId: packageRepositoryId(process.env),
      sha: process.env.GITHUB_SHA,
      destination: resolve(target),
    });
    console.log(
      "Verified seven independent Workers, public assets and the D1 migration bundle.",
    );
  } catch (error) {
    console.error(
      "Cloudflare package verification failed:",
      error.message?.split("\n")[0]?.slice(0, 180),
    );
    process.exitCode = 1;
  }
}
