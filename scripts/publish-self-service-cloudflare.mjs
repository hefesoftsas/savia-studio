import { mkdtemp, rm, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { requireSelfServiceRepository } from "./self-service-ci.mjs";
import {
  gatewayOrigin,
  inspectBuild,
  bindBuild,
  root,
  toolEnv,
  wrangler,
} from "./self-service-workers.mjs";
import { standaloneIdentity } from "../infra/pulumi/standalone/identity.mjs";
import { createRuntimeCloudClient } from "../infra/pulumi/runtime-cloud.mjs";
import { bootstrapRuntimeWorkers } from "../infra/pulumi/runtime-bootstrap.mjs";
import { createBranchPublisher } from "../infra/pulumi/runtime-publisher-prepared-branch.mjs";
import {
  execFileWithInput,
  requireBranchBootstrapPassword,
} from "../infra/pulumi/runtime-publisher-branch.mjs";

export function deploymentTarget(env) {
  requireSelfServiceRepository(env);
  if (
    env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
    env.GITHUB_REF !== "refs/heads/main" ||
    !/^[0-9a-f]{40}$/.test(env.GITHUB_SHA ?? "") ||
    env.SELF_SERVICE_MODE !== "deploy" ||
    env.SELF_SERVICE_CLOUDFLARE_ENABLED !== "true"
  )
    throw new Error("Manual Cloudflare deployment on main is required");
  const identity = standaloneIdentity("fork-" + env.GITHUB_REPOSITORY_ID, env);
  const org = env.PULUMI_ORG;
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(org ?? "") ||
    org.toLowerCase() === "hefesoftsas"
  )
    throw new Error("An independent Pulumi Cloud organization is required");
  if (!env.CLOUDFLARE_API_TOKEN?.trim() || !env.PULUMI_ACCESS_TOKEN?.trim())
    throw new Error(
      "Configure the installation's own Cloudflare and Pulumi credentials",
    );
  requireBranchBootstrapPassword(env);
  return { ...identity, stack: org + "/savia-standalone/" + identity.slug };
}

export function verifyInstallation(value, target) {
  const expected = Object.values(target.names.workers);
  const isD1 = (id) =>
    typeof id === "string" &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
  if (
    !value ||
    value.accountId !== target.accountId ||
    value.repositoryId !== target.repositoryId ||
    value.slug !== target.slug ||
    value.documentsBucketName !== target.names.bucket ||
    !isD1(value.authD1Id) ||
    !isD1(value.domainD1Id) ||
    value.authD1Id === value.domainD1Id ||
    !Array.isArray(value.workers) ||
    value.workers.length !== expected.length ||
    new Set(value.workers.map((w) => w.cloudId)).size !== expected.length ||
    !expected.every((name) =>
      value.workers.some(
        (w) => w.name === name && /^[a-f0-9]{32}$/.test(w.cloudId),
      ),
    )
  )
    throw new Error("Pulumi outputs do not match this installation");
  return value;
}

export async function provision(target, env, work, run = execFileWithInput) {
  const cli = async (args) =>
    (
      await run("pulumi", [...args, "--non-interactive"], {
        cwd: join(root, "infra/pulumi/standalone"),
        // The Go CLI needs a username even on a runner without a passwd entry.
        env: { ...env, USER: "savia-release", LOGNAME: "savia-release" },
      })
    ).stdout;
  await cli(["login", "https://api.pulumi.com"]);
  await cli(["stack", "select", target.stack, "--create"]);
  const outputs = async () =>
    JSON.parse(
      await cli(["stack", "output", "--stack", target.stack, "--json"]),
    );
  const prior = await outputs();
  if (Object.keys(prior).length) verifyInstallation(prior.installation, target);
  const plan = join(work, "infrastructure.plan");
  await cli([
    "preview",
    "--stack",
    target.stack,
    "--save-plan",
    plan,
    "--suppress-outputs",
  ]);
  await cli([
    "up",
    "--stack",
    target.stack,
    "--yes",
    "--skip-preview",
    "--plan",
    plan,
    "--suppress-outputs",
  ]);
  const result = verifyInstallation((await outputs()).installation, target);
  if (prior.installation) {
    const before = prior.installation;
    if (
      before.authD1Id !== result.authD1Id ||
      before.domainD1Id !== result.domainD1Id ||
      before.workers.some(
        (old) =>
          !result.workers.some(
            (w) => w.name === old.name && w.cloudId === old.cloudId,
          ),
      )
    )
      throw new Error("Existing resource identities changed");
  }
  return result;
}

export async function checkHealth(
  origin,
  { request = fetch, sleep = wait } = {},
) {
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      const read = async (path) => {
        const response = await request(origin + path, {
          redirect: "error",
          signal: AbortSignal.timeout(12000),
        });
        if (response.status !== 200) throw new Error("Worker is not ready");
        return response.json();
      };
      const health = await read("/health");
      if (
        health.status === "ok" &&
        health.database === "ok" &&
        (await read("/api/auth/get-session")) === null
      )
        return;
    } catch {
      /* Routes and the authentication database can take time to initialize. */
    }
    if (attempt < 11) await sleep(5000);
  }
  throw new Error(
    "The application, database or anonymous session did not become healthy",
  );
}

export async function deployStandalone(
  directory,
  {
    env = process.env,
    run = execFileWithInput,
    createClient = createRuntimeCloudClient,
    health = checkHealth,
    phase = (message) => console.log(message),
  } = {},
) {
  const target = deploymentTarget(env);
  const { repositoryId, names, accountId } = target;
  const build = { repositoryId, sha: env.GITHUB_SHA, directory };
  await inspectBuild(build);
  const work = await mkdtemp(join(tmpdir(), "savia-independent-release-"));
  try {
    const base = toolEnv(env, work);
    const cloud = {
      ...base,
      CLOUDFLARE_ACCOUNT_ID: accountId,
      CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN,
      WRANGLER_LOAD_DOT_ENV: "false",
    };
    const client = createClient({ accountId, workers: [] }, { env: cloud });
    phase("Checking the selected account's workers.dev subdomain.");
    const { subdomain } = await client.api("/workers/subdomain");
    const origin = gatewayOrigin(names, subdomain);
    phase("Planning and applying the independent Pulumi stack.");
    const installation = await provision(
      target,
      {
        ...cloud,
        GITHUB_REPOSITORY: env.GITHUB_REPOSITORY,
        GITHUB_REPOSITORY_ID: repositoryId,
        PULUMI_ACCESS_TOKEN: env.PULUMI_ACCESS_TOKEN,
        PULUMI_SKIP_UPDATE_CHECK: "true",
      },
      work,
      run,
    );
    const { workers, authD1Id: auth, domainD1Id: domain } = installation;
    const artifact = await bindBuild({
      ...build,
      ids: { auth, domain },
      subdomain,
      destination: join(work, "release"),
    });
    const inputs = { ...artifact, accountId, workers };
    // Keep the Pulumi token and administrator password out of every child process.
    const runWrangler = (args, { cwd, input }) =>
      run(wrangler, args, { cwd, input, env: cloud });
    phase("Checking Worker ownership and binding private services.");
    const { createdWorkers } = await bootstrapRuntimeWorkers(inputs, {
      client,
      directory: work,
      runWrangler,
    });
    const publisher = await createBranchPublisher(inputs, {
      env: {
        ...cloud,
        BETTER_AUTH_BOOTSTRAP_PASSWORD: env.BETTER_AUTH_BOOTSTRAP_PASSWORD,
      },
      client,
      runWrangler,
      bootstrappedWorkers: createdWorkers,
      run: (command, args, { cwd, env: child }) => {
        if (command !== "node" || child.CLOUDFLARE_DATABASE_ID !== domain)
          throw new Error("Unexpected migration target");
        return run(command, args, {
          cwd,
          env: { ...cloud, CLOUDFLARE_DATABASE_ID: domain },
        });
      },
    });
    phase("Applying migrations and publishing the verified Workers.");
    await publisher.publish();
    phase("Checking the gateway, database and authentication.");
    await health(origin);
    return origin;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (!process.argv[2]) throw new Error("An extracted release is required");
    const origin = await deployStandalone(resolve(process.argv[2]));
    await appendFile(
      process.env.GITHUB_STEP_SUMMARY,
      "[Open your Savia installation](" + origin + ")\n",
    );
    console.log("Independent Cloudflare installation verified.");
  } catch {
    // Provider errors may include credentials, command arguments or signed URLs.
    console.error(
      "Cloudflare publication stopped. Check your dedicated environment, account permissions and the last reported phase.",
    );
    process.exitCode = 1;
  }
}
