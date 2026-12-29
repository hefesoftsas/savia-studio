import * as pulumi from "@pulumi/pulumi";
import { runPulumiProbe } from "./run-pulumi-probe.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { makeRuntimeProvider } from "./runtime-provider.mjs";

test("serialized provider code never captures execution-time credentials", async () => {
  await runPulumiProbe("serializeRuntime");
});

test("provider refresh is read-only and delete runs explicit runtime retirement", async () => {
  const inputs = {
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
  const calls = [];
  const factory = () => ({
    readSnapshot: async () => {
      calls.push("read");
      return {
        workerVersions: [{ ...inputs.workers[0], versionId: "v1" }],
        namespaceIds: [],
        attachments: [],
      };
    },
    retire: async (_state, options) => {
      calls.push("retire");
      assert.equal(options.deleteData, false);
    },
  });
  const provider = makeRuntimeProvider(factory);
  const created = await provider.create(inputs);
  const read = await provider.read(created.id, {
    ...created.outs,
    __provider: "serialized",
  });
  assert.equal(read.id, created.id);
  assert.deepEqual(await provider.diff(created.id, created.outs, inputs), {
    changes: false,
    replaces: [],
  });
  await provider.delete(created.id, created.outs);
  assert.deepEqual(calls, ["read", "read", "retire"]);
  assert.equal(JSON.stringify(created.outs).includes("serialized"), false);
});

test("preview accepts unresolved native IDs, while execution and unknown input fields stay strict", async () => {
  const unknown = pulumi.runtime.unknownValue;
  const provider = makeRuntimeProvider(() => {
    throw new Error("No API may run during check");
  });
  const unresolved = {
    accountId: "a".repeat(32),
    environment: "preview",
    workers: [{ name: "savia-preview", cloudId: unknown }],
    mode: "adopt",
    adoptionManifest: unknown,
  };
  assert.equal((await provider.check({}, unresolved)).failures, undefined);
  await assert.rejects(provider.create(unresolved), /identity/);
  assert.ok(
    (await provider.check({}, { ...unresolved, apiToken: "SECRET_CANARY" }))
      .failures,
  );
});
