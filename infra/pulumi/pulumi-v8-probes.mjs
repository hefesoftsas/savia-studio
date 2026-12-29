// Pulumi serializes JavaScript closures through the V8 inspector. These are
// SDK probes executed by Bun tests using the same Node runtime as deployment.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as pulumi from "@pulumi/pulumi";
import { makeRuntimeProvider } from "./runtime-provider.mjs";
import { makeVectorizeProvider } from "./vectorize-resource.mjs";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

async function serializeRuntime() {
  const canary = `credential-canary-${randomUUID()}`;
  const previous = process.env.SAVIA_SERIALIZATION_TEST_TOKEN;
  process.env.SAVIA_SERIALIZATION_TEST_TOKEN = canary;
  try {
    const provider = makeRuntimeProvider((inputs) => ({
      readSnapshot: async () => {
        if (!process.env.SAVIA_SERIALIZATION_TEST_TOKEN)
          throw new Error("Missing execution-time credential");
        return {
          workerVersions: inputs.workers.map((w) => ({
            ...w,
            versionId: "v1",
          })),
          namespaceIds: [],
          attachments: [],
        };
      },
      verifyArtifact: async () => {},
      publish: async () => {},
      recover: async () => {},
      pause: async () => {},
    }));
    const serialized = await pulumi.runtime.serializeFunction(() => provider);
    assert.equal(serialized.text.includes(canary), false);
    assert.match(serialized.text, /SAVIA_SERIALIZATION_TEST_TOKEN/);
    const exports = {};
    new Function("exports", "require", serialized.text)(
      exports,
      createRequire(import.meta.url),
    );
    const restored = exports[serialized.exportName]();
    const identity = {
      accountId: "a".repeat(32),
      environment: "preview",
      workers: [{ name: "savia-preview", cloudId: "b".repeat(32) }],
      mode: "adopt",
      adoptionManifest: {
        accountId: "a".repeat(32),
        environment: "preview",
        resources: [
          { kind: "worker", name: "savia-preview", cloudId: "b".repeat(32) },
        ],
      },
    };
    assert.equal((await restored.check({}, identity)).failures, undefined);
    const created = await restored.create(identity);
    const updated = await restored.update(created.id, created.outs, {
      ...identity,
      mode: "release",
      artifactDigest: "c".repeat(64),
      configDigest: "d".repeat(64),
      artifactDirectory: "/private/unit-artifact",
    });
    assert.equal(updated.outs.status, "ready");
    assert.equal(JSON.stringify(updated).includes(canary), false);
  } finally {
    if (previous === undefined)
      delete process.env.SAVIA_SERIALIZATION_TEST_TOKEN;
    else process.env.SAVIA_SERIALIZATION_TEST_TOKEN = previous;
  }
}

async function registerResource() {
  const dir = await mkdtemp(join(tmpdir(), "savia-runtime-compiled-"));
  const root = fileURLToPath(new URL("./", import.meta.url));
  try {
    execFileSync(
      process.execPath,
      [
        join(root, "node_modules/typescript/bin/tsc"),
        "--target",
        "ES2022",
        "--module",
        "NodeNext",
        "--moduleResolution",
        "NodeNext",
        "--skipLibCheck",
        "--allowJs",
        "--outDir",
        dir,
        join(root, "runtime-resource.ts"),
      ],
      { cwd: root, stdio: "pipe" },
    );
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({ type: "module" }),
    );
    await symlink(join(root, "node_modules"), join(dir, "node_modules"), "dir");
    pulumi.runtime.setMocks(
      {
        newResource: ({ inputs, name }) => ({
          id: name,
          state: {
            ...inputs,
            status: "ready",
            workerVersions: [{ versionId: "v1" }],
            namespaceIds: [],
            attachments: [],
          },
        }),
        call: ({ inputs }) => inputs,
      },
      "runtime-test",
      "unit",
    );
    const { RuntimeRelease } = await import(
      pathToFileURL(join(dir, "runtime-resource.js")).href
    );
    const release = new RuntimeRelease(
      "runtime",
      {
        accountId: "a".repeat(32),
        environment: "preview",
        workers: [{ name: "savia-preview", cloudId: "b".repeat(32) }],
        mode: "adopt",
      },
      () => ({}),
    );
    assert.equal(await pulumi.output(release.status).promise(), "ready");
    assert.deepEqual(await pulumi.output(release.namespaceIds).promise(), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function serializeVectorize(inputs) {
  const previous = process.env.SAVIA_VECTORIZE_TEST_TOKEN;
  process.env.SAVIA_VECTORIZE_TEST_TOKEN = "VECTORIZE_CREDENTIAL_CANARY";
  try {
    const provider = makeVectorizeProvider(async (input) => ({
      read: async () => ({
        name: input.name,
        config: { dimensions: 1024, metric: "cosine" },
      }),
    }));
    const serialized = await pulumi.runtime.serializeFunction(() => provider);
    assert.equal(
      serialized.text.includes(process.env.SAVIA_VECTORIZE_TEST_TOKEN),
      false,
    );
    const exports = {};
    new Function("exports", "require", serialized.text)(
      exports,
      createRequire(import.meta.url),
    );
    const restored = exports[serialized.exportName]();
    assert.deepEqual((await restored.create(inputs)).outs, inputs);
  } finally {
    if (previous === undefined) delete process.env.SAVIA_VECTORIZE_TEST_TOKEN;
    else process.env.SAVIA_VECTORIZE_TEST_TOKEN = previous;
  }
}

const probes = { serializeRuntime, registerResource, serializeVectorize };
const [, , name, input] = process.argv;
if (!Object.hasOwn(probes, name)) throw new Error("Unknown Pulumi SDK probe");
await probes[name](input ? JSON.parse(input) : undefined);
