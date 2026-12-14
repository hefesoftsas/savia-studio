import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";

const cli = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
const token = "savia_runner_" + "x".repeat(43);
const jobId = "e12a33ff-3dbf-4cf5-b494-c95feada35ba";
const lease = "e34f12a0-9dbe-4fac-9376-0c7d7af415aa";
const assetId = "87fba490-0054-4820-8199-ca989c423b07";

function invoke(config, helper, arguments_, input = "", env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...arguments_], {
      env: {
        ...process.env,
        SAVIA_RUNNER_CONFIG: config,
        SAVIA_RUNNER_INFERENCE: helper,
        ...env,
      },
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
          }[currentJob.input.filename] ?? "audio",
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
      version: "0.1.0",
    },
    { choices: [{ message: { content: "chat result" } }] },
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
    { mode: 0o644 },
  );
  const result = await invoke(config, "", ["doctor"]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /permissions/);
  assert.ok(!result.stderr.includes(token));
});
