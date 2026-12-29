import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { buildSecretUploads } from "./upload-cloudflare-secrets.mjs";
import { preserveCommandFailure } from "../infra/pulumi/command-diagnostics.mjs";
import { recordRuntimeTiming } from "../infra/pulumi/runtime-timing.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const failureCategories = new Set([
  "AUTH_BRIDGE_REJECTED",
  "REVISION_MISMATCH",
  "INITIALIZATION_FAILED",
  "UPSTREAM_REJECTED",
  "TRANSPORT_FAILED",
  "READINESS_MISMATCH",
]);

class AuthSessionExitedError extends Error {}
class AuthRevisionNotReadyError extends Error {}

async function reportInitializationFailure(response, recordFailure) {
  let body;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  const category = failureCategories.has(body?.error)
    ? body.error
    : "INITIALIZATION_FAILED";
  const status =
    Number.isInteger(body?.upstreamStatus) &&
    body.upstreamStatus >= 100 &&
    body.upstreamStatus <= 599
      ? `, upstream HTTP ${body.upstreamStatus}`
      : "";
  await recordFailure(category, status);
  return (
    response.status === 502 &&
    category === "REVISION_MISMATCH" &&
    body.upstreamStatus === 409
  );
}

export function validateAuthDeployment(environment, config, env) {
  if (
    !["preview", "production"].includes(environment) ||
    env.SAVIA_DEPLOY_ENVIRONMENT !== environment
  )
    throw new Error("Auth deployment environment mismatch");
  if (
    environment === "production" &&
    (env.PRODUCTION_OPERATIONS_ENABLED !== "true" ||
      env.GITHUB_REF !== "refs/heads/main")
  )
    throw new Error("Production operations are disabled");
  const service =
    environment === "preview" ? "savia-auth-preview" : "savia-auth";
  const revision = config.vars?.SAVIA_AUTH_DEPLOYMENT_REVISION;
  const database = config.d1_databases?.find(
    (entry) => entry.binding === "AUTH_DB",
  );
  if (
    config.name !== service ||
    !/^[a-f\d]{40}$/.test(revision ?? "") ||
    !/^[a-f\d]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID ?? "") ||
    (config.account_id && config.account_id !== env.CLOUDFLARE_ACCOUNT_ID) ||
    !env.SAVIA_AUTH_D1_ID ||
    database?.database_id !== env.SAVIA_AUTH_D1_ID ||
    !env.SAVIA_AUTH_D1_NAME ||
    database?.database_name !== env.SAVIA_AUTH_D1_NAME
  )
    throw new Error("Auth deployment target or revision mismatch");
  return { service, revision };
}

async function availablePort() {
  const server = createServer();
  await new Promise((accept, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", accept);
  });
  const port = server.address().port;
  await new Promise((accept, reject) =>
    server.close((error) => (error ? reject(error) : accept())),
  );
  return port;
}

export async function initializeAuthDeployment(
  { environment, configPath },
  {
    env = process.env,
    start = spawn,
    request = fetch,
    report = console.log,
    wait = delay,
  } = {},
) {
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const { service, revision } = validateAuthDeployment(
    environment,
    config,
    env,
  );
  const credential = buildSecretUploads(environment, env).find(
    (upload) => upload.app === "auth",
  )?.secrets.SAVIA_INTERNAL_BRIDGE_KEY;
  if (!credential) throw new Error("Auth deployment credential is missing");
  const session = {
    environment,
    service,
    revision,
    credential,
    env,
    start,
    request,
    report,
  };
  // A fresh remote session can still route to the previous Worker. Only the
  // exact pre-write revision conflict can use the extended Preview window.
  const delays =
    environment === "preview" ? [2_000, 4_000, 8_000, 16_000, 30_000] : [2_000];
  for (let attempt = 0; ; attempt++) {
    try {
      return await initializeAuthSession(session);
    } catch (error) {
      if (attempt === 0 && error instanceof AuthSessionExitedError) {
        report(
          "Auth preparation: starting a new session after Wrangler exited.",
        );
        continue;
      }
      if (
        !(error instanceof AuthRevisionNotReadyError) ||
        attempt >= delays.length
      )
        throw error;
      report(
        "Auth preparation: waiting for the deployed revision before retrying.",
      );
      await wait(delays[attempt]);
    }
  }
}

async function initializeAuthSession({
  environment,
  service,
  revision,
  credential,
  env,
  start,
  request,
  report,
}) {
  const nonce = randomBytes(32).toString("hex");
  const directory = await mkdtemp(join(tmpdir(), "savia-auth-deployment-"));
  let child,
    exited = false,
    processExit,
    stdout = "",
    stderr = "";
  try {
    const path = join(directory, "wrangler.json");
    await writeFile(
      path,
      JSON.stringify({
        name: `savia-auth-${environment}-initialization-session`,
        main: join(root, "scripts/auth-deployment/worker.mjs"),
        compatibility_date: "2026-09-01",
        account_id: env.CLOUDFLARE_ACCOUNT_ID,
        workers_dev: false,
        preview_urls: false,
        services: [{ binding: "AUTH", service }],
        vars: { AUTH_REVISION: revision, PROBE_NONCE: nonce },
      }),
      { mode: 0o600 },
    );
    const port = await availablePort();
    const started = performance.now();
    report("Auth preparation: starting authenticated remote session.");
    child = start(
      join(root, "apps/api/node_modules/.bin/wrangler"),
      [
        "dev",
        "--remote",
        "--config",
        path,
        "--ip",
        "127.0.0.1",
        "--port",
        String(port),
        "--inspector-port",
        "0",
        "--show-interactive-dev-session=false",
      ],
      { cwd: root, env, detached: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    // Keep bounded subprocess output in private diagnostics, never CI stdout.
    child.stdout?.on("data", (chunk) => {
      stdout = (stdout + chunk.toString()).slice(-65_536);
    });
    child.stderr?.on("data", (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-65_536);
    });
    child.on("exit", (exitCode, signal) => {
      exited = true;
      processExit = { exitCode, signal };
    });
    child.on("error", () => {
      exited = true;
    });
    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 90_000;
    let ready = false;
    while (Date.now() < deadline && !exited) {
      try {
        const response = await request(`${base}/ready`, {
          signal: AbortSignal.timeout(5_000),
          redirect: "error",
        });
        if (response.ok && (await response.json()).nonce === nonce) {
          ready = true;
          break;
        }
      } catch {
        /* The authenticated remote session is still starting. */
      }
      if (!exited) await delay(1_000);
    }
    await recordRuntimeTiming(
      env.SAVIA_RUNTIME_OPERATION_DIRECTORY,
      "auth-init:session",
      performance.now() - started,
      ready && !exited ? "success" : "failure",
    );
    if (!ready || exited) {
      report("Auth preparation: remote session unavailable.");
      if (processExit)
        throw new AuthSessionExitedError(
          "Auth initialization session unavailable",
        );
      throw new Error("Auth initialization session unavailable");
    }
    report("Auth preparation: initializing the bound source revision.");
    const requestStarted = performance.now();
    const recordFailure = async (category, status = "") => {
      report(`Auth preparation: initialization failed (${category}${status}).`);
      // Never forward response bodies, remote text or credentials to CI.
      await recordRuntimeTiming(
        env.SAVIA_RUNTIME_OPERATION_DIRECTORY,
        `auth-init:${category.toLowerCase().replaceAll("_", "-")}`,
        performance.now() - requestStarted,
        "failure",
      );
    };
    let response;
    try {
      response = await request(`${base}/initialize`, {
        method: "POST",
        headers: {
          "x-savia-bridge-key": credential,
          "x-savia-probe-nonce": nonce,
        },
        signal: AbortSignal.timeout(120_000),
        redirect: "error",
      });
    } catch {
      await recordFailure("TRANSPORT_FAILED");
      throw new Error("Auth initialization transport failed");
    }
    if (!response.ok) {
      // This conflict comes from the revision check before any Auth writes.
      if (await reportInitializationFailure(response, recordFailure))
        throw new AuthRevisionNotReadyError(
          "Auth deployment revision is not ready",
        );
      throw new Error("Auth preparation failed");
    }
    let result;
    try {
      result = await response.json();
    } catch {
      await recordFailure("INITIALIZATION_FAILED");
      throw new Error("Auth initialization response was invalid");
    }
    if (result?.status !== "ready" || result?.revision !== revision) {
      await recordFailure("READINESS_MISMATCH");
      throw new Error("Auth deployment readiness mismatch");
    }
    report("Auth preparation: revision ready.");
    return { status: "ready", revision };
  } catch (error) {
    await preserveCommandFailure({
      directory: env.SAVIA_RUNTIME_OPERATION_DIRECTORY,
      executable: "wrangler",
      operation: "auth-initialization-session",
      error: { ...processExit, stdout, stderr },
    });
    throw error;
  } finally {
    if (child?.pid) {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        /* Already stopped. */
      }
      const deadline = Date.now() + 5_000;
      while (!exited && Date.now() < deadline) await delay(100);
      if (!exited) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          /* Already stopped. */
        }
      }
    }
    await rm(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  Promise.resolve()
    .then(() => {
      if (
        args.length !== 4 ||
        args[0] !== "--environment" ||
        args[2] !== "--config"
      )
        throw new Error(
          "Use --environment <preview|production> --config <frozen Auth config>",
        );
      return initializeAuthDeployment({
        environment: args[1],
        configPath: resolve(args[3]),
      });
    })
    .then((result) =>
      console.log(`Auth prepared for source revision ${result.revision}.`),
    )
    .catch(() => {
      console.error(
        "Auth deployment preparation failed; application publication is blocked.",
      );
      process.exitCode = 1;
    });
}
