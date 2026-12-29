import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const storageImage =
  "chrislusf/seaweedfs:4.47@sha256:ce9e796f1fe6f06968f4c04bdaf8f678dad9c8acdfef3d244133d71bfa6bf882";

// Run inside the application container. Its HTTP health check covers the
// database. SeaweedFS can list a bucket before its file volumes are ready.
// Require a read of the exact attachment. Never recreate a missing object.
export const storageProbe = `
import { GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
const env = process.env;
const [fileIdHash, contentHash] = process.argv.slice(1);
const hash = data => createHash("sha256").update(data).digest("hex");
const client = new S3Client({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  forcePathStyle: true,
  maxAttempts: 1,
  credentials: {
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  },
});
try {
  const deadline = Date.now() + 90_000;
  process.exitCode = 1;
  while (Date.now() < deadline) {
    try {
      const Bucket = env.S3_BUCKET;
      const options = { abortSignal: AbortSignal.timeout(5_000) };
      const listing = await client.send(new ListObjectsV2Command({ Bucket }), options);
      const original = listing.Contents?.find(file => hash(file.Key.split("/").at(-1)) === fileIdHash);
      if (!original) {
        await delay(1_000);
        continue;
      }
      const restored = await client.send(new GetObjectCommand({ Bucket, Key: original.Key }), options);
      if (hash(await restored.Body.transformToByteArray()) !== contentHash) break;
      process.exitCode = 0;
      break;
    } catch {
      await delay(1_000);
    }
  }
} finally {
  client.destroy();
}
`;

// Require an explicit local tag. Never pull an application image.
export function validImage(image) {
  return (
    typeof image === "string" &&
    /^[a-z0-9]+(?:[._-][a-z0-9]+)*:[a-z0-9][a-z0-9_.-]{0,127}$/.test(image)
  );
}

function cleanEnvironment() {
  // Do not pass application credentials, proxy settings, or Compose overrides
  // from the caller to the fixture or test process.
  return Object.fromEntries(
    [
      "PATH",
      "HOME",
      "USERPROFILE",
      "SYSTEMROOT",
      "DOCKER_CONFIG",
      "TMPDIR",
      "TEMP",
      "TMP",
    ]
      .filter((key) => process.env[key] !== undefined)
      .map((key) => [key, process.env[key]]),
  );
}

async function reservePorts() {
  const servers = [createServer(), createServer()];
  try {
    for (const server of servers) {
      await new Promise((resolveListen, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolveListen);
      });
    }
    return servers.map((server) => server.address().port);
  } finally {
    await Promise.all(
      servers.map((server) => new Promise((done) => server.close(done))),
    );
  }
}

async function waitForHealth(origin, signal) {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    try {
      const response = await fetch(origin + "/health", {
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      });
      const state = await response.json();
      if (response.ok && state.status === "ok" && state.database === "ok")
        return;
    } catch {
      // The service may still be starting.
    }
    await new Promise((done) => setTimeout(done, 1000));
  }
  throw new Error("Health check timed out.");
}

export function containsSecret(output, secrets) {
  return secrets.some((secret) => secret && output.includes(secret));
}

async function main(image) {
  if (!validImage(image))
    throw new Error("Pass one local image name with a lowercase tag.");
  const baseEnv = cleanEnvironment();
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  let stage = "checking the local Docker context";
  let temp;
  let compose;
  let started = false;
  let project;
  let secrets = [];
  const run = async (
    command,
    args,
    env = baseEnv,
    cwd = root,
    cancellable = true,
  ) => {
    // Child output can contain credentials or session data. Never print it.
    const result = await exec(command, args, {
      cwd,
      env,
      maxBuffer: 32 * 1024 * 1024,
      timeout: 600_000,
      ...(cancellable ? { signal: controller.signal } : {}),
    });
    return result.stdout + result.stderr;
  };
  try {
    const context = (await run("docker", ["context", "show"])).trim();
    if (!/^[a-zA-Z0-9_.-]+$/.test(context)) throw new Error();
    const endpoint = (
      await run("docker", [
        "context",
        "inspect",
        context,
        "--format",
        "{{.Endpoints.docker.Host}}",
      ])
    ).trim();
    if (!/^(unix|npipe):\/\//.test(endpoint)) throw new Error();
    const docker = (args, env, cancellable = true) =>
      run("docker", ["--context", context, ...args], env, root, cancellable);

    stage = "checking the local application image";
    await docker(["image", "inspect", image]);
    stage = "checking the pinned storage image";
    try {
      await docker(["image", "inspect", storageImage]);
    } catch {
      // A blank Docker config prevents the public pull from using registry
      // credentials stored in the caller's Docker configuration.
      temp = await mkdtemp(join(tmpdir(), "savia-provider-smoke-"));
      await run("docker", [
        "--config",
        temp,
        "--host",
        endpoint,
        "pull",
        storageImage,
      ]);
    }

    stage = "creating the private fixture";
    project = "savia-smoke-" + randomUUID().replaceAll("-", "");
    // Check ownership before any cleanup can touch Docker resources.
    for (const args of [
      ["ps", "-aq", "--filter", "label=com.docker.compose.project=" + project],
      [
        "volume",
        "ls",
        "-q",
        "--filter",
        "label=com.docker.compose.project=" + project,
      ],
      [
        "network",
        "ls",
        "-q",
        "--filter",
        "label=com.docker.compose.project=" + project,
      ],
    ]) {
      if ((await docker(args)).trim()) throw new Error();
    }
    temp ??= await mkdtemp(join(tmpdir(), "savia-provider-smoke-"));
    const [port, storagePort] = await reservePorts();
    const origin = `http://127.0.0.1:${port}`;
    const secret = () => randomBytes(32).toString("hex");
    const password = randomBytes(24).toString("base64url");
    const email = "smoke-admin@example.test";
    const values = {
      SAVIA_PUBLIC_ORIGIN: origin,
      SAVIA_DATABASE_DRIVER: "sqlite",
      SAVIA_AUTH_SECRET: secret(),
      SAVIA_ENCRYPTION_KEY: secret(),
      SAVIA_CAPTCHA_SECRET: secret(),
      SAVIA_BOOTSTRAP_EMAIL: email,
      SAVIA_BOOTSTRAP_PASSWORD: password,
      S3_PUBLIC_ENDPOINT: `http://127.0.0.1:${storagePort}`,
      S3_BUCKET: "savia-documents",
      S3_REGION: "us-east-1",
      S3_ACCESS_KEY_ID: "savia-" + randomBytes(10).toString("hex"),
      S3_SECRET_ACCESS_KEY: secret(),
    };
    secrets = [
      password,
      values.SAVIA_AUTH_SECRET,
      values.SAVIA_ENCRYPTION_KEY,
      values.SAVIA_CAPTCHA_SECRET,
      values.S3_ACCESS_KEY_ID,
      values.S3_SECRET_ACCESS_KEY,
    ];
    const envFile = join(temp, "fixture.env");
    const override = join(temp, "images.json");
    const stateFile = join(temp, "state.json");
    await writeFile(
      envFile,
      Object.entries(values)
        .map(([key, value]) => `${key}=${value}`)
        .join("\n") + "\n",
      { mode: 0o600 },
    );
    await writeFile(
      override,
      JSON.stringify({
        services: {
          "storage-config": { image },
          "storage-init": { image },
          savia: { image },
        },
      }),
      { mode: 0o600 },
    );
    const composeEnv = {
      ...baseEnv,
      SAVIA_ENV_FILE: envFile,
      SAVIA_BIND: "127.0.0.1",
      SAVIA_S3_BIND: "127.0.0.1",
      SAVIA_PORT: String(port),
      SAVIA_S3_PORT: String(storagePort),
    };
    compose = (args, cancellable = true) =>
      docker(
        [
          "compose",
          "--project-name",
          project,
          "--project-directory",
          root,
          "--env-file",
          envFile,
          "-f",
          join(root, "docker-compose.self-hosted.yml"),
          "-f",
          override,
          ...args,
        ],
        composeEnv,
        cancellable,
      );

    const checkLogs = async () => {
      const logs = await compose(["logs", "--no-color"]);
      if (containsSecret(logs, secrets))
        throw new Error("Fixture credentials appeared in container logs.");
    };
    const testEnv = {
      ...baseEnv,
      SAVIA_DOCKER_TEST_ORIGIN: origin,
      TEST_EMAIL: email,
      TEST_PASSWORD: password,
      SAVIA_DOCKER_TEST_STATE_FILE: stateFile,
    };
    const runIntegration = async (round) => {
      const report = join(temp, `report-${round}.xml`);
      const output = await run(
        "bun",
        [
          "test",
          "--no-env-file",
          "--no-install",
          "--isolate",
          "--timeout=60000",
          "./test/docker.integration.test.ts",
          "--reporter=junit",
          "--reporter-outfile=" + report,
        ],
        testEnv,
        join(root, "apps/self-hosted"),
      ).catch(async () => {
        // Bun errors may contain MFA or session data. Report only source
        // line numbers from the integration test, never messages or URLs.
        const result = await readFile(report, "utf8").catch(() => "");
        const lines = [
          ...result.matchAll(/docker\.integration\.test\.ts:(\d{1,4}):\d+/g),
        ]
          .map((match) => match[1])
          .slice(0, 4);
        if (lines.length)
          stage += " (integration test lines " + lines.join(", ") + ")";
        throw new Error();
      });
      const state = JSON.parse(await readFile(stateFile, "utf8"));
      const totpSecret =
        state.totpURI && new URL(state.totpURI).searchParams.get("secret");
      if (!state.fixture || !totpSecret)
        throw new Error("The integration fixture was not saved.");
      if (!secrets.includes(totpSecret)) secrets.push(totpSecret);
      if (containsSecret(output, secrets))
        throw new Error("Fixture credentials appeared in test output.");
      const result = await readFile(report, "utf8");
      if (containsSecret(result, secrets))
        throw new Error("Fixture credentials appeared in test output.");
      const totals = result.match(/<testsuites\b[^>]*>/)?.[0] ?? "";
      if (!/\btests="2"/.test(totals) || !/\bfailures="0"/.test(totals) ||
          !/\bskipped="0"/.test(totals) || (result.match(/<testcase\b/g) ?? []).length !== 2 ||
          /<(?:failure|error|skipped)\b/.test(result))
        throw new Error("Both integration tests must pass.");
      await checkLogs();
      return state.fixture;
    };

    stage = "starting the disposable Compose project";
    started = true;
    await compose(["up", "-d", "--no-build", "--pull", "never", "savia"]);
    stage = "waiting for initial health";
    await waitForHealth(origin, controller.signal);
    if (process.env.GITHUB_SHA) {
      stage = "confirming the served revision";
      const revision = await fetch(origin + "/savia-docker-revision.txt", {
        redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
      });
      if (
        !revision.ok ||
        revision.headers.get("cache-control") !== "no-store" ||
        (await revision.text()) !== process.env.GITHUB_SHA + "\n"
      )
        throw new Error();
    }
    stage = "running the first integration pass";
    const { fileId, attachment } = await runIntegration(1);
    if (!fileId || !attachment) throw new Error();
    stage = "restarting the disposable services";
    await compose(["restart", "storage", "savia"]);
    stage = "waiting for database health after restart";
    await waitForHealth(origin, controller.signal);
    stage = "reading the original S3 attachment after restart";
    await compose([
      "exec",
      "-T",
      "--workdir",
      "/srv/apps/self-hosted",
      "savia",
      "node",
      "--input-type=module",
      "-e",
      storageProbe,
      createHash("sha256").update(fileId).digest("hex"),
      createHash("sha256").update(attachment).digest("hex"),
    ]);
    stage = "verifying persisted data after restart";
    await runIntegration(2);
    console.log(
      "Docker provider smoke passed: both tests passed before and after restart.",
    );
  } catch (error) {
    // Child-process errors can include command output. Only our own safe messages
    // are eligible for display.
    if (
      error.message === "Fixture credentials appeared in container logs." ||
      error.message === "Fixture credentials appeared in test output."
    )
      stage += " (credential disclosure detected)";
    throw new Error("Docker provider smoke failed while " + stage + ".");
  } finally {
    let cleanupFailed = false;
    if (started && compose) {
      try {
        await compose(
          ["down", "--volumes", "--remove-orphans", "--timeout", "35"],
          false,
        );
      } catch {
        cleanupFailed = true;
      }
    }
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    if (temp) await rm(temp, { recursive: true, force: true });
    if (cleanupFailed)
      throw new Error(
        "Disposable Compose cleanup failed for project " + project + ".",
      );
  }
}

if (
  process.argv[1] &&
  pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url
) {
  if (process.argv.length !== 3 || !validImage(process.argv[2])) {
    console.error(
      "Usage: node scripts/docker-provider-smoke.mjs LOCAL_IMAGE:TAG",
    );
    process.exitCode = 1;
  } else {
    try {
      await main(process.argv[2]);
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
