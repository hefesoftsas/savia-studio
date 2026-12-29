import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import {
  copyFile,
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import {
  prepareApiRuntime,
  tickCompanionScheduler,
} from "./dev-api-runtime.mjs";

test("ticks only the private local Companion recording scheduler", async () => {
  const key = "local-development-key";
  let calls = 0;
  await tickCompanionScheduler(key, async (url, init) => {
    calls++;
    assert.equal(url, "http://127.0.0.1:8787/__dev/companion/scheduled");
    assert.equal(init.method, "POST");
    assert.equal(init.headers.authorization, `Bearer ${key}`);
    assert.equal(init.redirect, "error");
    return new Response(null, { status: 204 });
  });
  assert.equal(calls, 1);
  await assert.rejects(
    tickCompanionScheduler(
      key,
      async () => new Response(null, { status: 503 }),
    ),
    /HTTP 503/,
  );
});

async function assertRuntimeReleasesPort(t, termination) {
  const root = await mkdtemp(resolve(tmpdir(), "savia-runtime-hangup-"));
  let runtime;
  let runtimeGroup;
  t.after(async () => {
    if (runtime?.exitCode === null && runtime.signalCode === null)
      runtime.kill("SIGKILL");
    if (runtimeGroup) {
      try {
        process.kill(-runtimeGroup, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(resolve(root, "scripts"));
  await copyFile(
    new URL("./dev-api-runtime.mjs", import.meta.url),
    resolve(root, "scripts/dev-api-runtime.mjs"),
  );
  for (const app of ["api", "connector-gateway"]) {
    await mkdir(resolve(root, `apps/${app}`), { recursive: true });
    await writeFile(
      resolve(root, `apps/${app}/wrangler.jsonc`),
      JSON.stringify({ name: app, main: "src/index.ts" }),
    );
  }
  await writeFile(
    resolve(root, "bun"),
    `#!/bin/sh
exec "$SAVIA_TEST_NODE" "$SAVIA_TEST_WORKER"
`,
    { mode: 0o700 },
  );
  const worker = resolve(root, "local-worker.cjs");
  await writeFile(
    worker,
    `const { spawn } = require("node:child_process");
if (process.env.CRASH_ONCE && !require("node:fs").existsSync("recovered")) {
  require("node:fs").writeFileSync("recovered", "1");
  process.exit(1);
}
process.on("SIGTERM", () => process.exit(7));
spawn(process.execPath, ["-e",
'process.on("SIGTERM", () => {});' +
'const server = require("node:http").createServer((_, response) => response.end("ok"));' +
'server.listen(0, "127.0.0.1", () => console.log(process.argv[1], server.address().port));',
String(process.pid)
], { stdio: "inherit" });
`,
  );
  // The local stack starts this launcher with Node.js. The test runner's
  // executable is Bun and has different signal and process-group semantics.
  runtime = spawn("node", ["scripts/dev-api-runtime.mjs"], {
    cwd: root,
    env: {
      PATH: `${root}:${process.env.PATH}`,
      SAVIA_TEST_NODE: "node",
      SAVIA_TEST_WORKER: worker,
      CRASH_ONCE: termination === "transient failure" ? "1" : "",
      SAVIA_FLOWS_ENABLED: "0",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const [ready] = await once(runtime.stdout, "data", {
    signal: AbortSignal.timeout(5000),
  });
  const [pid, port] = ready.toString().trim().split(" ").map(Number);
  assert.ok(pid > 0 && port > 0);
  runtimeGroup = pid;
  const checkPort = () =>
    fetch(`http://127.0.0.1:${port}`, {
      signal: AbortSignal.timeout(2000),
      headers: { connection: "close" },
    });
  assert.equal(await (await checkPort()).text(), "ok");

  // The server inherits stdout. Wait for that descriptor to close so the
  // assertion observes the entire worker group, including its last child.
  const exit = once(runtime, "close", { signal: AbortSignal.timeout(5000) });
  if (termination === "launcher hangup") runtime.kill("SIGHUP");
  else process.kill(runtimeGroup, "SIGTERM");
  assert.deepEqual(await exit, [7, null]);
  // Rebind the exact address. A cached HTTP connection may reset after the
  // worker exits, which does not establish whether its listener was released.
  const replacement = createServer();
  try {
    replacement.listen({ port, host: "127.0.0.1", exclusive: true });
    await once(replacement, "listening", { signal: AbortSignal.timeout(2000) });
    assert.equal(replacement.address().port, port);
  } finally {
    if (replacement.listening) replacement.close();
  }
}

for (const termination of [
  "launcher hangup",
  "worker wrapper exit",
  "transient failure",
]) {
  test(`releases the local API port after ${termination}`, (t) =>
    assertRuntimeReleasesPort(t, termination));
}

async function runtimeExitWithSimulatedGroupEperm(t, platform) {
  const root = await mkdtemp(resolve(tmpdir(), "savia-runtime-darwin-exit-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(resolve(root, "scripts"));
  await copyFile(
    new URL("./dev-api-runtime.mjs", import.meta.url),
    resolve(root, "scripts/dev-api-runtime.mjs"),
  );
  for (const app of ["api", "connector-gateway"]) {
    await mkdir(resolve(root, `apps/${app}`), { recursive: true });
    await writeFile(
      resolve(root, `apps/${app}/wrangler.jsonc`),
      JSON.stringify({ name: app, main: "src/index.ts" }),
    );
  }
  await writeFile(resolve(root, "bun"), "#!/bin/sh\nexit 0\n", {
    mode: 0o700,
  });
  const platformEperm = resolve(root, `${platform}-eperm.mjs`);
  await writeFile(
    platformEperm,
    `Object.defineProperty(process, "platform", { value: ${JSON.stringify(platform)} });
const nativeKill = process.kill.bind(process);
process.kill = (pid, signal) => {
  if (pid < 0) {
    const error = new Error("simulated Darwin stale process group");
    error.code = "EPERM";
    throw error;
  }
  return nativeKill(pid, signal);
};
`,
  );
  const runtime = spawn(
    "node",
    ["--import", platformEperm, "scripts/dev-api-runtime.mjs"],
    {
      cwd: root,
      env: {
        PATH: `${root}:${process.env.PATH}`,
        SAVIA_FLOWS_ENABLED: "0",
      },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  const stderr = [];
  runtime.stderr.on("data", (chunk) => stderr.push(chunk));
  const [code, signal] = await once(runtime, "close", {
    signal: AbortSignal.timeout(5000),
  });
  return { code, signal, stderr: Buffer.concat(stderr).toString() };
}

test("preserves a clean Wrangler exit when Darwin rejects a stale process group", async (t) => {
  const result = await runtimeExitWithSimulatedGroupEperm(t, "darwin");
  assert.deepEqual([result.code, result.signal], [0, null], result.stderr);
  assert.equal(result.stderr, "");
});

test("keeps reporting unexpected process-group errors on other platforms", async (t) => {
  const result = await runtimeExitWithSimulatedGroupEperm(t, "linux");
  assert.deepEqual([result.code, result.signal], [1, null]);
  assert.match(result.stderr, /Could not stop the local API runtime/);
});

test("enables the private local Flows binding only for an explicitly enabled local runtime", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "savia-flows-core-config-"));
  for (const app of ["api", "connector-gateway"]) {
    await mkdir(resolve(root, `apps/${app}`), { recursive: true });
    await writeFile(
      resolve(root, `apps/${app}/wrangler.jsonc`),
      JSON.stringify({ name: app, main: "src/index.ts" }),
    );
  }
  await mkdir(resolve(root, "apps/flows/.wrangler"), { recursive: true });
  await writeFile(
    resolve(root, "apps/flows/.wrangler/local-secrets.json"),
    JSON.stringify({ bridgeSecret: "local-bridge-" + "x".repeat(32) }),
  );
  const [enabledCore, connectors] = await prepareApiRuntime(root, {
    SAVIA_FLOWS_ENABLED: "1",
  });
  const config = JSON.parse(await readFile(enabledCore, "utf8"));
  assert.deepEqual(config.services, [
    { binding: "SAVIA_FLOWS", service: "savia-flows" },
  ]);
  const variables = parseEnv(
    await readFile(resolve(enabledCore, "../.dev.vars"), "utf8"),
  );
  assert.equal(
    variables.SAVIA_FLOWS_BRIDGE_SECRET,
    "local-bridge-" + "x".repeat(32),
  );
  assert.equal(variables.SAVIA_FLOWS_LOCAL_ONLY, "true");
  const connectorVariables = parseEnv(
    await readFile(resolve(connectors, "../.dev.vars"), "utf8"),
  );
  assert.equal(connectorVariables.SAVIA_FLOWS_BRIDGE_SECRET, undefined);
  const [disabledCore] = await prepareApiRuntime(root, {});
  const disabledConfig = JSON.parse(await readFile(disabledCore, "utf8"));
  assert.equal(disabledConfig.services, undefined);
});

test("isolates core and connector configs while supplying their scoped secret vars", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "savia-runtime-"));
  for (const [app, name] of [
    ["api", "savia-agencies"],
    ["connector-gateway", "savia-connectors"],
  ]) {
    await mkdir(resolve(root, `apps/${app}`), { recursive: true });
    await writeFile(
      resolve(root, `apps/${app}/wrangler.jsonc`),
      JSON.stringify({
        name,
        main: "src/index.ts",
        d1_databases: [
          {
            binding: "DB",
            database_id: "local",
            migrations_dir: "../../migrations",
          },
        ],
      }),
    );
  }
  await mkdir(resolve(root, "infra/secrets"), { recursive: true });
  await writeFile(
    resolve(root, "apps/api/.dev.vars"),
    'NANGO_API_KEY="core-file-key"',
  );
  await writeFile(
    resolve(root, "infra/secrets/assistant-api.dev.env"),
    'NANGO_API_KEY="environment-key"',
  );
  await writeFile(
    resolve(root, "infra/secrets/connector-gateway.dev.env"),
    'EXTENSION_CONNECTIONS_ENCRYPTION_KEY="connector-key"',
  );
  const configs = await prepareApiRuntime(root, {
    SAVIA_PUBLIC_ORIGIN: "http://127.0.0.1:5174",
    PLUGIN_REGISTRY_TENANTS: '{"tenant:1":{}}',
    COMPANION_ENABLED: "true",
    COMPANION_STT_MODEL: "openai/whisper-large-v3",
  });
  assert.equal(configs.length, 2);
  for (const path of [configs[0]]) {
    const config = JSON.parse(await readFile(path, "utf8"));
    assert.equal(config.d1_databases[0].database_id, "local");
    assert.equal(config.vars, undefined);
    assert.equal(
      config.main,
      resolve(root, "scripts/plugin-development/worker.ts"),
    );
    const file = resolve(path, "../.dev.vars");
    const vars = parseEnv(await readFile(file, "utf8"));
    assert.equal(vars.NANGO_API_KEY, "environment-key");
    assert.equal(vars.SAVIA_PUBLIC_ORIGIN, "http://127.0.0.1:5174");
    assert.equal(vars.PLUGIN_REGISTRY_TENANTS, '{"tenant:1":{}}');
    assert.equal(vars.COMPANION_ENABLED, "true");
    assert.equal(vars.COMPANION_STT_MODEL, "openai/whisper-large-v3");
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  }
  const coreVars = parseEnv(
    await readFile(resolve(configs[0], "../.dev.vars"), "utf8"),
  );
  assert.equal(coreVars.EXTENSION_CONNECTIONS_ENCRYPTION_KEY, "connector-key");
  assert.match(coreVars.STUDIO_INTEGRATION_KEY, /^[a-f0-9]{64}$/);
  assert.match(coreVars.SAVIA_PLUGIN_DEV_KEY, /^[a-f0-9]{64}$/);
  assert.notEqual(
    coreVars.SAVIA_PLUGIN_DEV_KEY,
    coreVars.STUDIO_INTEGRATION_KEY,
  );
  const keyFile = resolve(
    root,
    "apps/api/.wrangler/local-runtime/studio-integration-key",
  );
  assert.equal(
    await readFile(keyFile, "utf8"),
    coreVars.STUDIO_INTEGRATION_KEY,
  );
  assert.equal((await stat(keyFile)).mode & 0o777, 0o600);
  assert.equal(
    (await stat(resolve(root, "apps/api/.wrangler/local-runtime"))).mode &
      0o777,
    0o700,
  );
  const restarted = await prepareApiRuntime(root, {
    SAVIA_PUBLIC_ORIGIN: "http://127.0.0.1:5174",
    PLUGIN_REGISTRY_TENANTS: '{"tenant:1":{}}',
  });
  const restartedVars = parseEnv(
    await readFile(resolve(restarted[0], "../.dev.vars"), "utf8"),
  );
  assert.equal(
    restartedVars.STUDIO_INTEGRATION_KEY,
    coreVars.STUDIO_INTEGRATION_KEY,
  );

  await writeFile(
    resolve(root, "apps/api/.dev.vars"),
    'NANGO_API_KEY="core-file-key"\nCRM_INTEGRATION_KEY="stored-key"',
  );
  const legacyConfigured = await prepareApiRuntime(root, {});
  const legacyVars = parseEnv(
    await readFile(resolve(legacyConfigured[0], "../.dev.vars"), "utf8"),
  );
  assert.equal(legacyVars.CRM_INTEGRATION_KEY, "stored-key");
  assert.equal(legacyVars.STUDIO_INTEGRATION_KEY, undefined);

  await writeFile(
    resolve(root, "apps/api/.dev.vars"),
    'NANGO_API_KEY="core-file-key"\nCRM_INTEGRATION_KEY="stored-key"\nSTUDIO_INTEGRATION_KEY="core-configured-key"',
  );
  const configured = await prepareApiRuntime(root, {});
  const configuredVars = parseEnv(
    await readFile(resolve(configured[0], "../.dev.vars"), "utf8"),
  );
  assert.equal(configuredVars.STUDIO_INTEGRATION_KEY, "core-configured-key");
  const explicitlyConfigured = await prepareApiRuntime(root, {
    STUDIO_INTEGRATION_KEY: "environment-configured-key",
  });
  const explicitVars = parseEnv(
    await readFile(resolve(explicitlyConfigured[0], "../.dev.vars"), "utf8"),
  );
  assert.equal(
    explicitVars.STUDIO_INTEGRATION_KEY,
    "environment-configured-key",
  );
  assert.equal(
    (await readFile(resolve(root, "apps/api/.dev.vars"), "utf8")).includes(
      "core-file-key",
    ),
    true,
  );
  const connectorVars = parseEnv(
    await readFile(resolve(configs[1], "../.dev.vars"), "utf8"),
  );
  assert.deepEqual(connectorVars, {
    EXTENSION_CONNECTIONS_ENCRYPTION_KEY: "connector-key",
  });
});
