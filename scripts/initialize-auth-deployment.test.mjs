import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  mkdtemp,
  writeFile,
  rm,
  access,
  readdir,
  readFile,
} from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  initializeAuthDeployment,
  validateAuthDeployment,
} from "./initialize-auth-deployment.mjs";
import { readRuntimeTimings } from "../infra/pulumi/runtime-timing.mjs";

const revision = "a".repeat(40);
const config = {
  name: "savia-auth-preview",
  vars: { SAVIA_AUTH_DEPLOYMENT_REVISION: revision },
  d1_databases: [
    {
      binding: "AUTH_DB",
      database_id: "auth-id",
      database_name: "savia-auth-preview",
    },
  ],
};
const env = {
  CLOUDFLARE_ACCOUNT_ID: "b".repeat(32),
  SAVIA_DEPLOY_ENVIRONMENT: "preview",
  SAVIA_AUTH_D1_ID: "auth-id",
  SAVIA_AUTH_D1_NAME: "savia-auth-preview",
};
for (const key of [
  "BETTER_AUTH_SECRET",
  "SAVIA_MCP_SHARED_SECRET",
  "SAVIA_REQUEST_ENCRYPTION_KEY",
  "EXTENSION_CONNECTIONS_ENCRYPTION_KEY",
  "ASSISTANT_SETTINGS_ENCRYPTION_KEY",
  "STUDIO_INTEGRATION_KEY",
  "NANGO_API_KEY",
])
  env[key] = "SECRET_CANARY";

test("initialization rejects mismatched environment, account, database and source before starting a session", () => {
  assert.deepEqual(validateAuthDeployment("preview", config, env), {
    service: "savia-auth-preview",
    revision,
  });
  for (const changed of [
    { ...config, name: "savia-auth" },
    { ...config, account_id: "c".repeat(32) },
    { ...config, vars: {} },
    { ...config, d1_databases: [] },
  ])
    assert.throws(
      () => validateAuthDeployment("preview", changed, env),
      /mismatch/,
    );
  assert.throws(
    () => validateAuthDeployment("production", config, env),
    /mismatch/,
  );
  assert.throws(
    () =>
      validateAuthDeployment("production", config, {
        ...env,
        SAVIA_DEPLOY_ENVIRONMENT: "production",
      }),
    /Production operations are disabled/,
  );
});

test("deployment initializes only its bound revision, validates readiness and removes temporary config", async () => {
  const directory = await mkdtemp(join(tmpdir(), "auth-initialize-test-"));
  const configPath = join(directory, "auth.json");
  await writeFile(configPath, JSON.stringify(config));
  try {
    for (const outcome of [
      "ready",
      "mismatch",
      "forged",
      "wrong-outer-status",
      "wrong-upstream-status",
      "transport",
      "forbidden",
      "failed",
    ]) {
      const valid = outcome === "ready";
      let probeConfig, probePath;
      const requests = [];
      const stages = [];
      const result = initializeAuthDeployment(
        { environment: "preview", configPath },
        {
          env,
          wait: async () => assert.fail("Unexpected propagation retry"),
          report: (stage) => stages.push(stage),
          start: (binary, args, options) => {
            assert.match(binary, /wrangler$/);
            assert.ok(args.includes("--remote"));
            assert.deepEqual(options.stdio, ["ignore", "pipe", "pipe"]);
            probePath = args[args.indexOf("--config") + 1];
            const source = readFileSync(probePath, "utf8");
            assert.doesNotMatch(source, /SECRET_CANARY|x-savia-bridge-key/);
            probeConfig = JSON.parse(source);
            assert.deepEqual(probeConfig.services, [
              { binding: "AUTH", service: "savia-auth-preview" },
            ]);
            return new EventEmitter();
          },
          request: async (url, options) => {
            requests.push({ url, options });
            if (url.endsWith("/ready"))
              return Response.json({ nonce: probeConfig.vars.PROBE_NONCE });
            assert.equal(
              options.headers["x-savia-probe-nonce"],
              probeConfig.vars.PROBE_NONCE,
            );
            assert.match(
              options.headers["x-savia-bridge-key"],
              /^[a-f\d]{64}$/,
            );
            if (outcome === "transport") throw new TypeError("fetch failed");
            if (outcome.startsWith("wrong-"))
              return Response.json(
                {
                  error: "REVISION_MISMATCH",
                  upstreamStatus:
                    outcome === "wrong-upstream-status" ? 503 : 409,
                },
                { status: outcome === "wrong-outer-status" ? 409 : 502 },
              );
            if (outcome === "forbidden" || outcome === "failed")
              return Response.json(
                outcome === "forbidden"
                  ? { error: "AUTH_BRIDGE_REJECTED", upstreamStatus: 403 }
                  : { error: "INITIALIZATION_FAILED", upstreamStatus: 503 },
                { status: 502 },
              );
            return outcome === "forged"
              ? Response.json(
                  {
                    error: "AUTH_BRIDGE_REJECTED;SECRET_CANARY",
                    upstreamStatus: "403 SECRET_CANARY",
                  },
                  { status: 502 },
                )
              : Response.json({
                  status: "ready",
                  revision: valid ? revision : "c".repeat(40),
                });
          },
        },
      );
      if (valid) assert.deepEqual(await result, { status: "ready", revision });
      else if (outcome === "mismatch") {
        await assert.rejects(result, /readiness mismatch/);
        assert.match(stages.join("\n"), /READINESS_MISMATCH/);
      } else if (outcome === "transport") {
        await assert.rejects(result, /initialization transport failed/);
        assert.match(stages.join("\n"), /TRANSPORT_FAILED/);
      } else if (outcome.startsWith("wrong-")) {
        await assert.rejects(result, /Auth preparation failed/);
      } else if (outcome === "forbidden" || outcome === "failed") {
        await assert.rejects(result, /Auth preparation failed/);
        assert.match(stages.join("\n"), /upstream HTTP (403|503)/);
      } else {
        await assert.rejects(result, /Auth preparation failed/);
        assert.match(stages.join("\n"), /INITIALIZATION_FAILED/);
        assert.doesNotMatch(
          stages.join("\n"),
          /SECRET_CANARY|AUTH_BRIDGE_REJECTED/,
        );
      }
      assert.equal(requests.length, 2);
      await assert.rejects(access(probePath), /ENOENT/);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

for (const [environment, readyAt, expectedPauses] of [
  ["preview", 2, [2_000]],
  ["preview", 4, [2_000, 4_000, 8_000]],
  ["preview", 6, [2_000, 4_000, 8_000, 16_000, 30_000]],
  ["preview", null, [2_000, 4_000, 8_000, 16_000, 30_000]],
  ["production", null, [2_000]],
]) {
  test(`bounds ${environment} Auth propagation retries (ready on session ${readyAt ?? "never"})`, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "auth-revision-retry-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const configPath = join(directory, "auth.json");
    const service =
      environment === "preview" ? "savia-auth-preview" : "savia-auth";
    await writeFile(configPath, JSON.stringify({ ...config, name: service }));
    const probes = [];
    const requests = [];
    const pauses = [];
    const stages = [];
    const result = initializeAuthDeployment(
      { environment, configPath },
      {
        env: {
          ...env,
          SAVIA_DEPLOY_ENVIRONMENT: environment,
          SAVIA_RUNTIME_OPERATION_DIRECTORY: directory,
          PRODUCTION_OPERATIONS_ENABLED: "true",
          SAVIA_BACKUP_CONTROL_SECRET: "fixture".repeat(6),
          GITHUB_REF: "refs/heads/main",
        },
        report: (stage) => stages.push(stage),
        wait: async (milliseconds) => {
          pauses.push(milliseconds);
          await assert.rejects(access(probes.at(-1).path), /ENOENT/);
        },
        start: (_binary, args) => {
          const path = args[args.indexOf("--config") + 1];
          const probe = JSON.parse(readFileSync(path, "utf8"));
          assert.equal(probe.vars.AUTH_REVISION, revision);
          assert.deepEqual(probe.services, [{ binding: "AUTH", service }]);
          probes.push({ path, nonce: probe.vars.PROBE_NONCE });
          return new EventEmitter();
        },
        request: async (url, options) => {
          const { nonce } = probes.at(-1);
          if (url.endsWith("/ready")) return Response.json({ nonce });
          assert.equal(options.headers["x-savia-probe-nonce"], nonce);
          requests.push(options.headers["x-savia-bridge-key"]);
          if (probes.length === readyAt)
            return Response.json({ status: "ready", revision });
          return Response.json(
            { error: "REVISION_MISMATCH", upstreamStatus: 409 },
            { status: 502 },
          );
        },
      },
    );

    if (readyAt) assert.deepEqual(await result, { status: "ready", revision });
    else await assert.rejects(result, /revision is not ready/);
    assert.deepEqual(pauses, expectedPauses);
    assert.equal(probes.length, expectedPauses.length + 1);
    assert.equal(new Set(probes.map(({ nonce }) => nonce)).size, probes.length);
    assert.equal(requests.length, probes.length);
    assert.equal(new Set(requests).size, 1);
    const timings = await readRuntimeTimings(directory);
    assert.equal(
      timings.filter(({ label }) => label === "auth-init:revision-mismatch")
        .length,
      probes.length - (readyAt ? 1 : 0),
    );
    assert.doesNotMatch(
      JSON.stringify(timings),
      /SECRET_CANARY|nonce|revision is not ready/,
    );
    assert.match(stages.join("\n"), /REVISION_MISMATCH, upstream HTTP 409/);
    for (const { path } of probes) await assert.rejects(access(path), /ENOENT/);
  });
}

test("a late initialization failure cannot reuse a remaining propagation retry", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "auth-revision-failure-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const configPath = join(directory, "auth.json");
  await writeFile(configPath, JSON.stringify(config));
  let nonce;
  let requests = 0;
  const pauses = [];
  await assert.rejects(
    initializeAuthDeployment(
      { environment: "preview", configPath },
      {
        env: { ...env, SAVIA_RUNTIME_OPERATION_DIRECTORY: directory },
        report: () => {},
        wait: async (ms) => {
          pauses.push(ms);
        },
        start: (_binary, args) => {
          nonce = JSON.parse(
            readFileSync(args[args.indexOf("--config") + 1], "utf8"),
          ).vars.PROBE_NONCE;
          return new EventEmitter();
        },
        request: async (url) => {
          if (url.endsWith("/ready")) return Response.json({ nonce });
          requests++;
          return Response.json(
            requests === 1
              ? { error: "REVISION_MISMATCH", upstreamStatus: 409 }
              : { error: "INITIALIZATION_FAILED", upstreamStatus: 503 },
            { status: 502 },
          );
        },
      },
    ),
    /Auth preparation failed/,
  );
  assert.equal(requests, 2);
  assert.deepEqual(pauses, [2_000]);
  const timings = await readRuntimeTimings(directory);
  assert.deepEqual(
    timings
      .filter(({ outcome }) => outcome === "failure")
      .map(({ label }) => label),
    ["auth-init:revision-mismatch", "auth-init:initialization-failed"],
  );
});

test("restarts a remote session that exits by signal before initializing the bound revision once", async () => {
  const directory = await mkdtemp(join(tmpdir(), "auth-session-retry-"));
  const configPath = join(directory, "auth.json");
  await writeFile(configPath, JSON.stringify(config));
  const probes = [];
  let initializationRequests = 0;
  try {
    const result = await initializeAuthDeployment(
      { environment: "preview", configPath },
      {
        env: { ...env, SAVIA_RUNTIME_OPERATION_DIRECTORY: directory },
        report: () => {},
        start: (_binary, args) => {
          const path = args[args.indexOf("--config") + 1];
          const nonce = JSON.parse(readFileSync(path, "utf8")).vars.PROBE_NONCE;
          probes.push({ path, nonce });
          const child = new EventEmitter();
          if (probes.length === 1)
            queueMicrotask(() => child.emit("exit", null, "SIGTERM"));
          return child;
        },
        request: async (url, options) => {
          const probe = probes.at(-1);
          if (url.endsWith("/ready"))
            return probes.length === 1
              ? new Response(null, { status: 503 })
              : Response.json({ nonce: probe.nonce });
          initializationRequests += 1;
          assert.equal(options.headers["x-savia-probe-nonce"], probe.nonce);
          return Response.json({ status: "ready", revision });
        },
      },
    );
    assert.deepEqual(result, { status: "ready", revision });
    assert.equal(initializationRequests, 1);
    assert.equal(probes.length, 2);
    assert.notEqual(probes[0].nonce, probes[1].nonce);
    for (const { path } of probes) await assert.rejects(access(path), /ENOENT/);
    const diagnosticDirectory = join(directory, "command-errors");
    const [diagnosticFile] = await readdir(diagnosticDirectory);
    const diagnostic = JSON.parse(
      await readFile(join(diagnosticDirectory, diagnosticFile), "utf8"),
    );
    assert.equal(diagnostic.exitcode, null);
    assert.equal(diagnostic.signal, "SIGTERM");
    assert.deepEqual(
      (await readRuntimeTimings(directory)).map(({ label, outcome }) => ({
        label,
        outcome,
      })),
      [
        { label: "auth-init:session", outcome: "failure" },
        { label: "auth-init:session", outcome: "success" },
      ],
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("failed remote session preserves private diagnostics and reports a safe stage", async () => {
  const directory = await mkdtemp(join(tmpdir(), "auth-session-failure-"));
  const configPath = join(directory, "auth.json");
  await writeFile(configPath, JSON.stringify(config));
  const stages = [];
  try {
    await assert.rejects(
      initializeAuthDeployment(
        { environment: "preview", configPath },
        {
          env: { ...env, SAVIA_RUNTIME_OPERATION_DIRECTORY: directory },
          report: (stage) => stages.push(stage),
          start: () => {
            const child = new EventEmitter();
            child.stdout = new EventEmitter();
            child.stderr = new EventEmitter();
            queueMicrotask(() => {
              child.stderr.emit("data", Buffer.from("PRIVATE_SESSION_FAILURE"));
              child.emit("exit", 1);
            });
            return child;
          },
          request: async () => new Response(null, { status: 503 }),
        },
      ),
      /session unavailable/,
    );
    const records = await readdir(join(directory, "command-errors"));
    assert.equal(records.length, 2);
    for (const name of records) {
      const record = JSON.parse(
        await readFile(join(directory, "command-errors", name), "utf8"),
      );
      assert.match(record.stderr, /PRIVATE_SESSION_FAILURE/);
      assert.equal(record.exitcode, 1);
    }
    assert.match(stages.join("\n"), /session/);
    assert.doesNotMatch(
      stages.join("\n"),
      /PRIVATE_SESSION_FAILURE|SECRET_CANARY/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
