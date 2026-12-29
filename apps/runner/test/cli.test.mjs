import { spawn } from "node:child_process";
import { createServer } from "node:http";
import {
  chmod,
  copyFile,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { version } from "../package.json";

const cli = fileURLToPath(new URL("../dist/savia-runner", import.meta.url));
const token = "savia_runner_" + "x".repeat(43);
const jobId = "e12a33ff-3dbf-4cf5-b494-c95feada35ba";
const lease = "e34f12a0-9dbe-4fac-9376-0c7d7af415aa";
const assetId = "87fba490-0054-4820-8199-ca989c423b07";

function invoke(
  config,
  helper,
  arguments_,
  input = "",
  env = {},
  binary = cli,
  cwd,
) {
  return new Promise((resolve, reject) => {
    const childEnv = { ...process.env, ...env };
    if (config === undefined) delete childEnv.SAVIA_RUNNER_CONFIG;
    else childEnv.SAVIA_RUNNER_CONFIG = config;
    if (helper === undefined) delete childEnv.SAVIA_RUNNER_INFERENCE;
    else childEnv.SAVIA_RUNNER_INFERENCE = helper;
    const child = spawn(binary, arguments_, {
      env: childEnv,
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (value) => (stdout += value));
    child.stderr.setEncoding("utf8").on("data", (value) => (stderr += value));
    child.stdin.on("error", () => {}); // The CLI may reject a command before reading input.
    child.stdin.end(input);
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

test("pairs with Savia and executes diagnostic and AI jobs through the same queue", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "savia-runner-test-"));
  const config = join(dir, "configuration", "runner.json");
  const helper = join(dir, "inference");
  const apiRoot = "/v1/companion/runner";
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(
    helper,
    `#!${process.execPath}
let source = "";
for await (const part of process.stdin) source += part;
const {operation, args} = JSON.parse(source);
let result;
switch (operation) {
  case "runner_ai_ready": case "runner_audio_conversion_ready": result = true; break;
  case "runner_ai_generate": result = { choices: [{message: {content: args.request.messages.at(-1).content}}] }; break;
  case "runner_ai_analyze_pdf":
    if (Buffer.from(args.pdfBase64, "base64").toString() !== "%PDF-test") process.exit(1);
    result = { analysis: "PDF result" }; break;
  case "runner_ai_transcribe_audio":
    if (Buffer.from(args.audioBase64, "base64").toString() !== "audio") process.exit(1);
    result = { text: "audio result " + args.format }; break;
  default: process.exit(1);
}
process.stdout.write(JSON.stringify(result));
`,
    { mode: 0o700 },
  );

  const docx = zipSync({
    "word/document.xml": strToU8(
      '<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>Report</w:t></w:r></w:p></w:body></w:document>',
    ),
  });
  const xlsx = zipSync({
    "xl/workbook.xml": strToU8(
      '<workbook xmlns:r="urn:relationship"><sheets><sheet name="Budget" r:id="rId1"/></sheets></workbook>',
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    "xl/worksheets/sheet1.xml": strToU8(
      '<worksheet><sheetData><row><c r="A1"><v>42</v></c></row></sheetData></worksheet>',
    ),
  });
  const audioFormats = ["wav", "ogg", "mp3", "m4a"];
  const jobs = [
    { kind: "diagnostic", capability: "diagnostic" },
    {
      kind: "savia.ai.chat",
      capability: "savia-ai",
      input: { messages: [{ role: "user", content: "chat result" }] },
    },
    {
      kind: "savia.ai.vision",
      capability: "savia-ai-vision",
      input: { messages: [{ role: "user", content: "vision result" }] },
    },
    {
      kind: "savia.ai.whatsapp-pdf",
      capability: "savia-ai-whatsapp-pdf",
      input: {
        assetId,
        size: 9,
        storageDate: "2026-12-29",
        connectionId: "connection",
        messageId: "message",
        sha256: "a".repeat(64),
        prompt: "prompt",
        expiresAt: Date.now() + 60_000,
      },
    },
    {
      kind: "savia.ai.document",
      capability: "savia-ai-documents",
      input: {
        assetId,
        filename: "sample.pdf",
        system: "system",
        prompt: "prompt",
        recordId: "1",
        object: "sample",
        version: 1,
      },
    },
    ...["sample.docx", "sample.xlsx"].map((filename) => ({
      kind: "savia.ai.office-document",
      capability: "savia-ai-office-documents",
      input: {
        assetId,
        filename,
        system: "system",
        prompt: "prompt",
        recordId: "1",
        object: "sample",
        version: 1,
      },
    })),
    ...audioFormats.map((format) => {
      const conversion = ["mp3", "m4a"].includes(format) ? "-converted" : "";
      return {
        kind: "savia.ai.transcription" + conversion,
        capability: "savia-ai-transcription" + conversion,
        input: { assetId, expiresAt: Date.now() + 60_000, format, size: 5 },
      };
    }),
  ];
  const runCount = jobs.length + 1;
  const completed = [];
  const serverErrors = [];
  let currentJob;
  const server = createServer(async (request, response) => {
    try {
      let body = "";
      for await (const part of request) body += part;
      assert.equal(request.headers.authorization, `Bearer ${token}`);
      response.setHeader("content-type", "application/json");
      if (
        request.url === `${apiRoot}/jobs?sections=1` &&
        request.method === "GET"
      ) {
        response.end(JSON.stringify({ data: [] }));
      } else if (request.url === `${apiRoot}/claim`) {
        currentJob = jobs.shift();
        const { capabilities } = JSON.parse(body);
        assert.ok(capabilities.includes("savia-ai-office-documents"));
        if (currentJob) assert.ok(capabilities.includes(currentJob.capability));
        response.end(
          JSON.stringify({
            data: currentJob ? { ...currentJob, id: jobId, lease } : null,
          }),
        );
      } else if (request.url === `${apiRoot}/jobs/${jobId}/assets`) {
        const isAudio = currentJob.kind.startsWith("savia.ai.transcription");
        assert.deepEqual(JSON.parse(body), {
          assetId: isAudio ? `${assetId}-0` : assetId,
          lease,
        });
        response.setHeader("content-type", "application/octet-stream");
        response.setHeader("cache-control", "no-store");
        response.end(
          {
            "sample.docx": docx,
            "sample.xlsx": xlsx,
            "sample.pdf": "%PDF-test",
          }[currentJob.input.filename] ??
            (currentJob.kind === "savia.ai.whatsapp-pdf"
              ? "%PDF-test"
              : "audio"),
        );
      } else if (request.url === `${apiRoot}/jobs/${jobId}/complete`) {
        const data = JSON.parse(body);
        assert.equal(data.lease, lease);
        completed.push(data.result);
        response.end(JSON.stringify({ data: {} }));
      } else {
        throw new Error(`Unexpected request ${request.method} ${request.url}`);
      }
    } catch (error) {
      serverErrors.push(error);
      response.writeHead(500).end("{}");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;

  const invalid = await invoke(
    config,
    helper,
    ["pair", "--server", "http://remote.example"],
    token,
  );
  assert.equal(invalid.code, 1);
  await assert.rejects(stat(config), { code: "ENOENT" });
  const paired = await invoke(
    config,
    helper,
    ["pair", "--server", origin],
    `${token}\n`,
  );
  assert.equal(paired.code, 0, paired.stderr);
  assert.ok(!paired.stdout.includes(token));
  assert.equal((await stat(config)).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(await readFile(config, "utf8")), {
    origin,
    token,
  });

  const doctor = await invoke(config, helper, ["doctor"]);
  assert.equal(doctor.code, 0, doctor.stderr);
  assert.match(doctor.stdout, /FFmpeg/);
  for (let index = 0; index < runCount; index++) {
    const run = await invoke(config, helper, ["run-once"]);
    assert.equal(run.code, 0, run.stderr);
  }
  assert.deepEqual(serverErrors, []);
  assert.deepEqual(completed, [
    {
      platform: process.platform === "darwin" ? "macos" : process.platform,
      arch: process.arch,
      version,
    },
    { choices: [{ message: { content: "chat result" } }] },
    { choices: [{ message: { content: "vision result" } }] },
    { analysis: "PDF result" },
    { analysis: "PDF result" },
    { analysis: JSON.stringify({ request: "prompt", documentText: "Report" }) },
    {
      analysis: JSON.stringify({
        request: "prompt",
        documentText: "Sheet: Budget\nA1: 42",
      }),
    },
    ...audioFormats.map((format) => ({ text: "audio result " + format })),
  ]);
});

test("refuses group-readable credentials before any server request", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "savia-runner-permissions-"));
  const config = join(dir, "runner.json");
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(
    config,
    JSON.stringify({ origin: "http://127.0.0.1:1", token }),
    { mode: 0o600 },
  );
  // A restrictive host umask would otherwise silently create a valid fixture.
  await chmod(config, 0o640);
  assert.equal((await stat(config)).mode & 0o777, 0o640);
  const result = await invoke(config, "", ["doctor"]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /permissions/);
  assert.ok(!result.stderr.includes(token));
});

test("resolves the sibling helper through a symlink and ignores automatic environment files", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "savia-runner-relocation-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const binary = join(dir, "savia-runner");
  const command = join(dir, "command");
  const config = join(dir, "runner.json");
  const marker = join(dir, "helper-calls");
  const preloadMarker = join(dir, "preloaded");
  await copyFile(cli, binary);
  await symlink(binary, command);
  await writeFile(
    join(dir, "savia-runner-inference"),
    `#!/bin/sh
input=$(cat)
case "$input" in
  *runner_ai_ready*) operation=runner_ai_ready ;;
  *runner_audio_conversion_ready*) operation=runner_audio_conversion_ready ;;
  *) exit 1 ;;
esac
printf '%s\\n' "$operation" >> "${marker}"
printf true
`,
    { mode: 0o700 },
  );
  await writeFile(join(dir, ".env"), `SAVIA_RUNNER_CONFIG=${config}\n`);
  await writeFile(join(dir, "bunfig.toml"), 'preload = ["./preload.js"]\n');
  await writeFile(
    join(dir, "preload.js"),
    `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(preloadMarker)}, "loaded");`,
  );

  const server = createServer((request, response) => {
    assert.equal(request.headers.authorization, `Bearer ${token}`);
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ data: [] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  await writeFile(config, JSON.stringify({ origin, token }), { mode: 0o600 });
  const env = { XDG_CONFIG_HOME: join(dir, "empty"), PATH: "/usr/bin:/bin" };
  const unloaded = await invoke(
    undefined,
    undefined,
    ["doctor"],
    "",
    env,
    command,
    dir,
  );
  assert.equal(unloaded.code, 1);
  assert.match(unloaded.stderr, /configuration could not be read/);
  await assert.rejects(stat(preloadMarker), { code: "ENOENT" });

  const doctor = await invoke(
    config,
    undefined,
    ["doctor"],
    "",
    env,
    command,
    dir,
  );
  assert.equal(doctor.code, 0, doctor.stderr);
  assert.match(doctor.stdout, /OpenCode Go credentials available/);
  assert.deepEqual((await readFile(marker, "utf8")).trim().split("\n").sort(), [
    "runner_ai_ready",
    "runner_audio_conversion_ready",
  ]);
  await assert.rejects(stat(preloadMarker), { code: "ENOENT" });
});

test("refuses symlinked credentials and invalid command arguments", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "savia-runner-links-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const config = join(dir, "runner.json");
  const link = join(dir, "linked.json");
  await writeFile(
    config,
    JSON.stringify({ origin: "http://127.0.0.1:1", token }),
    {
      mode: 0o600,
    },
  );
  await symlink(config, link);
  const linked = await invoke(link, "", ["doctor"]);
  assert.equal(linked.code, 1);
  assert.match(linked.stderr, /configuration could not be read/);
  assert.ok(!linked.stderr.includes(token));
  for (const args of [["doctor", "extra"], ["pair"], ["--version", "extra"]]) {
    const result = await invoke(config, "", args);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Invalid arguments/);
  }
});

test("graceful shutdown finishes the claimed job without claiming another", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "savia-runner-shutdown-"));
  const config = join(dir, "runner.json");
  const helper = join(dir, "helper");
  const started = join(dir, "started");
  const release = join(dir, "release");
  let claims = 0;
  let completed = 0;
  let child;
  t.after(async () => {
    child?.kill("SIGKILL");
    await rm(dir, { recursive: true, force: true });
  });
  await writeFile(
    helper,
    `#!${process.execPath}
import { existsSync, writeFileSync } from "node:fs";
let input = "";
for await (const part of process.stdin) input += part;
const { operation } = JSON.parse(input);
if (operation.endsWith("_ready")) process.stdout.write("true");
else {
  writeFileSync(${JSON.stringify(started)}, "started");
  for (let count = 0; count < 200 && !existsSync(${JSON.stringify(release)}); count++)
    await new Promise((resolve) => setTimeout(resolve, 25));
  process.stdout.write(JSON.stringify({ choices: [{ message: { content: "done" } }] }));
}
`,
    { mode: 0o700 },
  );
  const apiRoot = "/v1/companion/runner";
  const server = createServer(async (request, response) => {
    for await (const _ of request) {
    }
    response.setHeader("content-type", "application/json");
    if (request.url === `${apiRoot}/jobs?sections=1`) {
      response.end(JSON.stringify({ data: [] }));
    } else if (request.url === `${apiRoot}/claim`) {
      claims++;
      response.end(
        JSON.stringify({
          data: {
            id: jobId,
            lease,
            kind: "savia.ai.chat",
            capability: "savia-ai",
            input: { messages: [{ role: "user", content: "test" }] },
          },
        }),
      );
    } else if (request.url === `${apiRoot}/jobs/${jobId}/complete`) {
      completed++;
      response.end(JSON.stringify({ data: {} }));
    } else {
      response.writeHead(500).end("{}");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  await writeFile(config, JSON.stringify({ origin, token }), { mode: 0o600 });
  child = spawn(cli, ["run"], {
    env: {
      ...process.env,
      SAVIA_RUNNER_CONFIG: config,
      SAVIA_RUNNER_INFERENCE: helper,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (value) => (stderr += value));
  child.stdout.resume();
  const closed = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  for (let attempt = 0; ; attempt++) {
    if (
      await stat(started).then(
        () => true,
        () => false,
      )
    )
      break;
    if (attempt >= 200) throw new Error("Claimed job did not start");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  child.kill("SIGTERM");
  await writeFile(release, "release");
  assert.equal(await closed, 0, stderr);
  assert.equal(claims, 1);
  assert.equal(completed, 1);
});
