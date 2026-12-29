import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { version } from "../package.json";

assert.equal(process.platform, "linux");
assert.equal(process.argv.length, 3, "Pass an extracted Runner directory");
const directory = resolve(process.argv[2]);
for (const name of ["savia-runner", "savia-runner-inference", "BUN-LICENSE.md"])
  assert.ok(existsSync(join(directory, name)), "Missing " + name);
for (const name of ["node", "cli.mjs", "NODE-LICENSE"])
  assert.ok(!existsSync(join(directory, name)), "Unexpected " + name);

const home = await mkdtemp(join(tmpdir(), "savia-linux-smoke-"));
const command = join(home, "savia-runner");
const config = join(home, "runner.json");
const token = "savia_runner_" + "x".repeat(43);
const api = "/v1/companion/runner";
const job = {
  kind: "diagnostic",
  capability: "diagnostic",
  id: crypto.randomUUID(),
  lease: crypto.randomUUID(),
};
let diagnostic;
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const { pathname, search } = new URL(request.url);
    if (request.headers.get("authorization") !== "Bearer " + token)
      return new Response(null, { status: 401 });
    if (
      request.method === "GET" &&
      pathname + search === api + "/jobs?sections=1"
    )
      return Response.json({ data: [] });
    if (request.method === "POST" && pathname === api + "/claim") {
      const { capabilities } = await request.json();
      assert.deepEqual(capabilities, ["diagnostic"]);
      return Response.json({ data: job });
    }
    if (
      request.method === "POST" &&
      pathname === api + "/jobs/" + job.id + "/complete"
    ) {
      const body = await request.json();
      assert.equal(body.lease, job.lease);
      diagnostic = body.result;
      return Response.json({ data: {} });
    }
    return new Response(null, { status: 404 });
  },
});

async function run(action, expectedStatus) {
  const child = Bun.spawn([command, action], {
    cwd: home,
    env: {
      HOME: home,
      XDG_DATA_HOME: home,
      PATH: "/usr/bin:/bin",
      SAVIA_RUNNER_CONFIG: config,
    },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 30_000,
  });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  assert.equal(code, expectedStatus, action + " failed: " + stderr);
  return stdout.trim();
}

try {
  await symlink(join(directory, "savia-runner"), command);
  await writeFile(
    config,
    JSON.stringify({ origin: server.url.origin, token }),
    {
      mode: 0o600,
    },
  );
  assert.equal(await run("--version", 0), version);
  // The isolated home has no provider credentials, so doctor must report this.
  const doctor = await run("doctor", 1);
  assert.match(doctor, /API and key verified/);
  assert.match(doctor, /OpenCode Go credentials unavailable/);
  assert.match(doctor, /FFmpeg available\./);
  assert.match(await run("run-once", 0), /Runner job processed/);
  assert.deepEqual(diagnostic, {
    version,
    platform: "linux",
    arch: process.arch,
  });
  console.log("Verified Linux Runner " + version + " on " + process.arch);
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
