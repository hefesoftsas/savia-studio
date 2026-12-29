import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  containsSecret,
  storageProbe,
  validImage,
} from "./docker-provider-smoke.mjs";

const exec = promisify(execFile);
const script = join(
  dirname(fileURLToPath(import.meta.url)),
  "docker-provider-smoke.mjs",
);

test("accepts explicit local tags and rejects unsafe image arguments", () => {
  assert.equal(validImage("savia-provider-test:example"), true);
  assert.equal(validImage("savia-self-hosted:" + "a".repeat(40)), true);
  for (const image of [
    "savia",
    "savia:Latest",
    "registry.example/savia:tag",
    "--help",
    "savia:tag;echo",
  ])
    assert.equal(validImage(image), false);
});

test("detects fixture secrets without matching empty values", () => {
  assert.equal(containsSecret("safe output", ["", undefined, "secret"]), false);
  assert.equal(containsSecret("contains secret", ["secret"]), true);
});

test("waits for the saved attachment to become readable and rejects changed bytes", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "savia-storage-probe-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const sdk = join(cwd, "node_modules/@aws-sdk/client-s3");
  await mkdir(sdk, { recursive: true });
  await writeFile(
    join(sdk, "package.json"),
    JSON.stringify({
      type: "module",
      exports: "./index.js",
    }),
  );
  await writeFile(
    join(sdk, "index.js"),
    `
    export class ListObjectsV2Command {}
    export class GetObjectCommand {
      constructor({Key}) { this.key = Key; }
    }
    export class S3Client {
      reads = 0;
      async send(command) {
        if (command instanceof ListObjectsV2Command)
          return { Contents: [{Key:"tenant/record/other"}, {Key:"tenant/record/saved"}] };
        if (command.key !== "tenant/record/saved") process.exit(4);
        if (this.reads++ === 0) throw new Error("Volume still recovering");
        return {Body:{transformToByteArray: async () => Buffer.from(process.env.FIXTURE_DATA)}};
      }
      destroy() { if (this.reads !== 2) process.exit(3); }
    }
  `,
  );
  const hash = (value) => createHash("sha256").update(value).digest("hex");
  const probe = (data) =>
    exec(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        storageProbe,
        hash("saved"),
        hash("original"),
      ],
      { cwd, env: { FIXTURE_DATA: data }, timeout: 15_000 },
    );
  await probe("original");
  await assert.rejects(
    probe("corrupted"),
    (error) => error.code === 1 && !error.stderr,
  );
});

test("rejects remote Docker contexts and missing local images without pulling", async () => {
  const dir = await mkdtemp(join(tmpdir(), "savia-smoke-mock-"));
  const calls = join(dir, "calls");
  const docker = join(dir, "docker");
  try {
    await writeFile(
      docker,
      `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.MOCK_CALLS, JSON.stringify(args) + "\\n");
if (args[0] === "context" && args[1] === "show") console.log("fixture");
else if (args[0] === "context" && args[1] === "inspect")
  console.log(process.env.MOCK_REMOTE ? "tcp://remote:2375" : "unix:///tmp/mock.sock");
else process.exitCode = 1;
`,
      { mode: 0o700 },
    );
    // The runner deliberately discards caller environment variables, so the
    // mock records its arguments next to its own executable.
    await writeFile(
      docker,
      (await readFile(docker, "utf8"))
        .replace("process.env.MOCK_CALLS", JSON.stringify(calls))
        .replace(
          "process.env.MOCK_REMOTE",
          'fs.existsSync(__dirname + "/remote")',
        ),
      { mode: 0o700 },
    );
    const env = { PATH: dir + ":" + process.env.PATH };
    await writeFile(join(dir, "remote"), "");
    await assert.rejects(
      exec(process.execPath, [script, "savia:test"], { env }),
    );
    let recorded = await readFile(calls, "utf8");
    assert.equal(recorded.includes('"image"'), false);
    await rm(join(dir, "remote"));
    await writeFile(calls, "");
    await assert.rejects(
      exec(process.execPath, [script, "savia:test"], { env }),
    );
    recorded = await readFile(calls, "utf8");
    assert.match(recorded, /"image","inspect","savia:test"/);
    assert.equal(recorded.includes('"pull"'), false);
    assert.equal(recorded.includes('"compose"'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runs both passes and cleans up with a simulated Docker CLI", async () => {
  const dir = await mkdtemp(join(tmpdir(), "savia-smoke-e2e-"));
  const bin = join(dir, "bin");
  const app = join(dir, "apps/self-hosted");
  try {
    await mkdir(bin, { recursive: true });
    await mkdir(join(app, "node_modules/.bin"), { recursive: true });
    await mkdir(join(dir, "scripts"));
    await copyFile(script, join(dir, "scripts/docker-provider-smoke.mjs"));
    await writeFile(join(dir, "docker-compose.self-hosted.yml"), "");
    await writeFile(
      join(bin, "docker"),
      `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const root = path.dirname(__dirname);
const args = process.argv.slice(2);
const record = (value) => fs.appendFileSync(path.join(root, "actions"), value + "\\n");
const pidFile = path.join(root, "server-pid");
function stop() {
  if (fs.existsSync(pidFile)) {
    try { process.kill(Number(fs.readFileSync(pidFile, "utf8"))); } catch {}
    fs.unlinkSync(pidFile);
  }
}
function start() {
  const server = spawn(process.execPath, ["-e",
    "setTimeout(() => require('node:http').createServer((q,r) => {r.setHeader('content-type','application/json');r.end(JSON.stringify({status:'ok',database:'ok'}))}).listen(Number(process.argv[1]), '127.0.0.1'), 150)",
    process.env.SAVIA_PORT], { detached: true, stdio: "ignore" });
  fs.writeFileSync(pidFile, String(server.pid));
  server.unref();
}
if (args[0] === "context" && args[1] === "show") console.log("fixture");
else if (args[0] === "context" && args[1] === "inspect") console.log("unix:///tmp/mock.sock");
else if (args[0] === "--context") {
  const action = args.find((x) => ["inspect", "ps", "ls", "up", "restart", "exec", "logs", "down"].includes(x));
  if (args.includes("compose")) {
    record(action);
    if (action === "up") {
      if (!args.includes("--no-build") || !args.includes("never")) process.exit(2);
      start();
    } else if (action === "restart") {
      stop(); start(); fs.writeFileSync(path.join(root, "restarted"), "");
    } else if (action === "exec") {
      const probe=args[args.indexOf("-e")+1];
      if (!probe.includes("GetObjectCommand") || /CreateBucket|PutBucket|PutObject/.test(probe)) process.exit(2);
      if (args.slice(-2).some(x=>!/^[a-f0-9]{64}$/.test(x))) process.exit(2);
      if (!args.includes("/srv/apps/self-hosted") || !fs.existsSync(path.join(root, "restarted"))) process.exit(2);
    } else if (action === "down") stop();
    else if (action === "logs" && fs.existsSync(path.join(root, "leak"))) {
      console.log(fs.readFileSync(process.env.SAVIA_ENV_FILE, "utf8"));
    }
  } else if (!action) process.exit(2);
} else process.exit(2);
`,
      { mode: 0o700 },
    );
    await writeFile(
      join(bin, "bun"),
      `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(process.cwd(), "../..");
const state = process.env.SAVIA_DOCKER_TEST_STATE_FILE;
const args = process.argv.slice(2);
if (fs.existsSync(state) && !fs.existsSync(path.join(root, "restarted"))) process.exit(2);
fs.appendFileSync(path.join(root, "actions"), "bun\\n");
if (fs.existsSync(state) && fs.existsSync(path.join(root, "fail-integration"))) {
  fs.writeFileSync(args.find(arg => arg.startsWith("--reporter-outfile=")).slice("--reporter-outfile=".length), JSON.stringify({
    failureMessages: ["private response body at docker.integration.test.ts:314:8"],
  }));
  process.exit(1);
}
fs.writeFileSync(state, JSON.stringify({ totpURI: "otpauth://totp/Test?secret=MOCKTOTPSECRET", fixture: { fileId: "example", attachment:"bytes" } }));
fs.writeFileSync(args.find(arg => arg.startsWith("--reporter-outfile=")).slice("--reporter-outfile=".length), '<testsuites tests="2" skipped="0" failures="0"><testsuite><testcase/><testcase/></testsuite></testsuites>' );
`,
      { mode: 0o700 },
    );
    const env = {
      PATH: bin + ":" + dirname(process.execPath) + ":" + process.env.PATH,
    };
    const isolatedScript = join(dir, "scripts/docker-provider-smoke.mjs");
    // Each Compose command starts a separate mock process. Allow time for
    // those children when the full contract suite is running concurrently.
    const timeout = 60_000;
    const result = await exec(
      process.execPath,
      [isolatedScript, "savia:test"],
      { env, timeout },
    );
    assert.match(result.stdout, /both tests passed before and after restart/);
    const actions = (await readFile(join(dir, "actions"), "utf8"))
      .trim()
      .split("\n");
    assert.deepEqual(actions, [
      "up",
      "bun",
      "logs",
      "restart",
      "exec",
      "bun",
      "logs",
      "down",
    ]);
    await writeFile(join(dir, "fail-integration"), "");
    await assert.rejects(
      exec(process.execPath, [isolatedScript, "savia:test"], { env, timeout }),
      (error) =>
        error.stderr.includes("integration test lines 314") &&
        !error.stderr.includes("private response body"),
    );
    await rm(join(dir, "fail-integration"));
    await writeFile(join(dir, "leak"), "");
    await assert.rejects(
      exec(process.execPath, [isolatedScript, "savia:test"], {
        env,
        timeout,
      }),
      (error) =>
        error.stderr.includes("credential disclosure detected") &&
        !error.stderr.includes("SAVIA_AUTH_SECRET="),
    );
    assert.equal(
      (await readFile(join(dir, "actions"), "utf8")).trim().split("\n").at(-1),
      "down",
    );
    assert.equal(
      await readFile(join(dir, "server-pid"), "utf8").catch(() => ""),
      "",
    );
  } finally {
    // Also stop the mock server if an assertion interrupted the test.
    const pid = await readFile(join(dir, "server-pid"), "utf8").catch(() => "");
    if (pid) {
      try {
        process.kill(Number(pid));
      } catch {}
    }
    await rm(dir, { recursive: true, force: true });
  }
});
