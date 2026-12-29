import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { startCommand } from "./mcp-e2e-process.mjs";
import { fixtureConfig, isolateCompose } from "./mcp-e2e-fixture.mjs";

const executeFile = promisify(execFile);

test("command output and failed exits are propagated", async () => {
  const task = startCommand(
    process.execPath,
    ["-e", "process.stdout.write('fixture')"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  assert.equal(await task.done, "fixture");
  const failed = startCommand(process.execPath, ["-e", "process.exit(7)"], {
    stdio: "ignore",
  });
  await assert.rejects(failed.done, /exited 7/);
});

test("private log capture retains stderr without mixing it into JSON capture", async () => {
  const args = [
    "-e",
    "process.stdout.write('{}');process.stderr.write('private fixture diagnostic')",
  ];
  const options = { stdio: ["ignore", "pipe", "pipe"] };
  assert.equal(await startCommand(process.execPath, args, options).done, "{}");
  const logs = await startCommand(process.execPath, args, {
    ...options,
    captureStderr: true,
  }).done;
  assert.ok(logs.includes("{}"));
  assert.ok(logs.includes("private fixture diagnostic"));
});

test(
  "cancellation stops a wrapper and its SIGTERM-resistant descendant",
  { timeout: 10000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "savia-e2e-process-"));
    const heartbeat = join(directory, "heartbeat");
    const descendant = `const fs=require('node:fs');process.on('SIGTERM',()=>{});setInterval(()=>fs.writeFileSync(process.argv[1],String(Date.now())),20);`;
    const wrapper = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(descendant)},process.argv[1]],{stdio:'inherit'});setInterval(()=>{},1000);`;
    const task = startCommand(process.execPath, ["-e", wrapper, heartbeat], {
      stdio: "ignore",
    });
    // A stopped process is expected to return a nonzero exit status.
    void task.done.catch(() => {});
    try {
      const deadline = Date.now() + 4000;
      while (true) {
        try {
          await readFile(heartbeat);
          break;
        } catch (error) {
          if (Date.now() > deadline) throw error;
          await delay(20);
        }
      }
      await task.stop();
      const stopped = await readFile(heartbeat, "utf8");
      await delay(150);
      assert.equal(await readFile(heartbeat, "utf8"), stopped);
      await assert.rejects(task.done);
    } finally {
      await task.stop();
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test("cancellation tolerates macOS reporting an exited group as unsignalable", async () => {
  const module = new URL("./mcp-e2e-process.mjs", import.meta.url);
  await executeFile(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import assert from "node:assert/strict";
import { startCommand } from ${JSON.stringify(module.href)};
Object.defineProperty(process, "platform", { value: "darwin" });
const kill = process.kill;
process.kill = (pid, signal) => {
  if (pid < 0 && signal === "SIGKILL") {
    throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
  }
  return kill(pid, signal);
};
const task = startCommand(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
await Promise.all([task.stop(), assert.rejects(task.done, /exited SIGTERM/)]);`,
    ],
    { timeout: 5000 },
  );
});

for (const [step, imageBuilt] of [
  ["build", false],
  ["build", true],
  ["logs", true],
  ["down", true],
]) {
  const stage = step === "build" ? `build (tagged: ${imageBuilt})` : step;
  test(`cancellation during Docker ${stage} completes disposable cleanup`, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "savia-e2e-interrupt-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const cleanupLog = join(directory, "cleanup.log");
    await writeFile(
      join(directory, "docker"),
      `#!/bin/sh
interrupt() {
  if [ "$1" = "$SAVIA_TEST_INTERRUPT_STEP" ]; then
    kill -TERM "$PPID"
    sleep 0.1
    kill -TERM "$PPID"
    sleep 0.2
  fi
}
case " $* " in
  *" config "*) printf '%s\\n' '{"services":{"savia":{},"storage":{}}}' ;;
  *" build "*) interrupt build ;;
  *" logs "*) interrupt logs ;;
  *" down "*) interrupt down; printf 'down\\n' >> "$SAVIA_TEST_CLEANUP_LOG" ;;
  *" image ls "*) [ "$SAVIA_TEST_TAGGED_IMAGE" != 1 ] || printf 'fixture-image\\n' ;;
  *" image rm "*) printf 'image rm\\n' >> "$SAVIA_TEST_CLEANUP_LOG" ;;
esac
`,
      { mode: 0o700 },
    );
    await writeFile(join(directory, "bun"), "#!/bin/sh\nexit 0\n", {
      mode: 0o700,
    });
    const runner = fileURLToPath(new URL("./mcp-e2e.mjs", import.meta.url));
    await assert.rejects(
      executeFile(process.execPath, [runner], {
        env: {
          PATH: `${directory}:${process.env.PATH}`,
          TMPDIR: directory,
          SAVIA_TEST_INTERRUPT_STEP: step,
          SAVIA_TEST_CLEANUP_LOG: cleanupLog,
          SAVIA_TEST_TAGGED_IMAGE: imageBuilt ? "1" : "0",
        },
        timeout: 5000,
      }),
      (error) => {
        assert.equal(error.code, 1);
        assert.match(error.stderr, /Private failure artifacts retained/);
        assert.doesNotMatch(error.stderr, /Cleanup failed/);
        return true;
      },
    );
    assert.equal(
      await readFile(cleanupLog, "utf8"),
      imageBuilt ? "down\nimage rm\n" : "down\n",
    );
    const files = await readdir(directory);
    assert.equal(
      files.filter((name) => name.startsWith("savia-mcp-e2e-")).length,
      1,
    );
  });
}

test("disposable fixtures isolate images, volumes and loopback ports", () => {
  const a = fixtureConfig("savia-mcp-e2e-abc", 18080, 18333);
  const b = fixtureConfig("savia-mcp-e2e-def", 28080, 28333);
  assert.notEqual(a.services.savia.image, b.services.savia.image);
  assert.deepEqual(a.services.savia.ports, ["127.0.0.1:18080:8080"]);
  assert.deepEqual(a.services.storage.ports, ["127.0.0.1:18333:8333"]);
  assert.equal(a.services.savia.image, a.services["storage-init"].image);
  assert.equal(a.services.savia.restart, "no");
});

test("refuses broad or existing project names and invalid ports", () => {
  for (const name of ["savia", "savia-self-hosted", "", "../savia"])
    assert.throws(() => fixtureConfig(name, 18080, 18333));
  for (const port of [0, -1, 65536, "8080"])
    assert.throws(() => fixtureConfig("savia-mcp-e2e-abc", port, 18333));
  assert.throws(() => fixtureConfig("savia-mcp-e2e-abc", 18080, 18080));
});

test("materialized Compose discards shared names and tolerates omitted profiles", () => {
  const base = {
    name: "savia-self-hosted",
    services: {
      savia: {},
      storage: {},
      "storage-init": {},
      "storage-config": {},
    },
    volumes: { database: { name: "savia-self-hosted_database" } },
    networks: { default: { name: "savia-self-hosted_default" } },
  };
  const isolated = isolateCompose(base, "savia-mcp-e2e-abc", 18080, 18333);
  assert.equal(isolated.name, "savia-mcp-e2e-abc");
  assert.equal(isolated.services.savia.environment.COMPANION_ENABLED, "true");
  assert.equal(base.services.savia.environment, undefined);
  assert.deepEqual(isolated.volumes.database, {});
  assert.deepEqual(isolated.networks.default, {});
  assert.equal(base.volumes.database.name, "savia-self-hosted_database");
  assert.throws(() =>
    isolateCompose(
      { ...base, volumes: { database: { external: true } } },
      "savia-mcp-e2e-abc",
      18080,
      18333,
    ),
  );
});

test("gives disposable cold starts time without changing the readiness probe or deployment", () => {
  const healthcheck = {
    test: ["CMD", "node", "check-health.mjs"],
    start_period: "30s",
    interval: "15s",
    timeout: "5s",
    retries: 5,
  };
  const base = { services: { savia: { healthcheck } } };
  const isolated = isolateCompose(base, "savia-mcp-e2e-abc", 18080, 18333);
  assert.deepEqual(isolated.services.savia.healthcheck, {
    ...healthcheck,
    start_period: "5m",
  });
  assert.equal(base.services.savia.healthcheck.start_period, "30s");
});

test("keeps the PostgreSQL fixture internal and disposable", () => {
  const base = {
    services: {
      savia: {},
      postgres: { ports: ["5432:5432"], restart: "unless-stopped" },
    },
    volumes: { postgres: { name: "savia-self-hosted_postgres" } },
  };
  const isolated = isolateCompose(base, "savia-mcp-e2e-abc", 18080, 18333);
  assert.deepEqual(isolated.services.postgres, { ports: [], restart: "no" });
  assert.deepEqual(isolated.volumes.postgres, {});
  assert.deepEqual(base.services.postgres.ports, ["5432:5432"]);
});
