import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { standaloneIdentity } from "./standalone/identity.mjs";
import { previewNames } from "../../scripts/preview-environment.mjs";

const env = {
  GITHUB_REPOSITORY_ID: "123456789012345678",
  GITHUB_REPOSITORY: "example-owner/example-fork",
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
};
const stack = `fork-${env.GITHUB_REPOSITORY_ID}`;

test("standalone identity rejects missing, malformed and mismatched identities", () => {
  for (const repositoryId of [
    undefined,
    "",
    "0",
    "01",
    "1".repeat(19),
    "../other",
  ])
    assert.throws(() =>
      standaloneIdentity(stack, { ...env, GITHUB_REPOSITORY_ID: repositoryId }),
    );
  for (const repository of [undefined, "", "owner", "a/b/c"])
    assert.throws(() =>
      standaloneIdentity(stack, { ...env, GITHUB_REPOSITORY: repository }),
    );
  for (const accountId of [undefined, "", "x".repeat(32), "a".repeat(31)])
    assert.throws(() =>
      standaloneIdentity(stack, { ...env, CLOUDFLARE_ACCOUNT_ID: accountId }),
    );
  for (const other of ["preview", "production", "fork-123", "", undefined])
    assert.throws(() => standaloneIdentity(other, env));
});

test("Pulumi creates only protected, retained, unimported fork resources", () => {
  const program = new URL("./standalone/index.mjs", import.meta.url).href;
  const script = `
    import * as pulumi from "@pulumi/pulumi";
    import { createHash } from "node:crypto";
    globalThis.fetch = () => { throw new Error("Network disabled"); };
    const resources = [], registrations = [];
    await pulumi.runtime.setMocks({
      newResource: args => {
        resources.push(args);
        const hash = createHash("sha256").update(args.name).digest("hex");
        return {
          id: hash.slice(0, 32),
          state: { ...args.inputs, uuid: hash.slice(0, 8) + "-1111-1111-1111-111111111111" },
        };
      },
      call: args => args.inputs,
    }, "savia-standalone", ${JSON.stringify(stack)});
    const monitor = pulumi.runtime.getMonitor();
    const register = monitor.registerResource.bind(monitor);
    monitor.registerResource = (request, callback) => {
      registrations.push({
        type: request.getType(), name: request.getName(),
        protect: request.getProtect(), retain: request.getRetainondelete(),
        importId: request.getImportid(),
      });
      return register(request, callback);
    };
    const program = await import(${JSON.stringify(program)});
    const installation = await pulumi.output(program.installation).promise();
    process.stdout.write(JSON.stringify({ installation, resources, registrations }));
  `;
  const result = JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: fileURLToPath(new URL(".", import.meta.url)),
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
  const names = previewNames(`fork-${env.GITHUB_REPOSITORY_ID}`);
  const { installation, resources, registrations } = result;
  const managed = resources.filter((row) => row.type.startsWith("cloudflare:"));
  const types = managed.map((row) => row.type);
  assert.equal(
    types.filter((type) => type === "cloudflare:index/d1Database:D1Database")
      .length,
    2,
  );
  assert.equal(
    types.filter((type) => type === "cloudflare:index/r2Bucket:R2Bucket")
      .length,
    1,
  );
  assert.equal(
    types.filter((type) => type === "cloudflare:index/worker:Worker").length,
    7,
  );
  assert.equal(managed.length, 10);
  for (const resource of managed) {
    assert.equal(resource.inputs.accountId, env.CLOUDFLARE_ACCOUNT_ID);
    const registration = registrations.find(
      (row) => row.type === resource.type && row.name === resource.name,
    );
    assert.equal(registration.protect, true);
    assert.equal(registration.retain, true);
    assert.equal(registration.importId, "");
  }
  const workers = managed.filter(
    (row) => row.type === "cloudflare:index/worker:Worker",
  );
  assert.deepEqual(
    workers.map((row) => row.inputs.name).sort(),
    Object.values(names.workers).sort(),
  );
  assert.ok(workers.every((row) => row.inputs.force === false));
  assert.ok(
    workers.every(
      (row) =>
        Object.keys(row.inputs).sort().join(",") === "accountId,force,name",
    ),
  );
  assert.deepEqual(Object.keys(installation).sort(), [
    "accountId",
    "authD1Id",
    "documentsBucketName",
    "domainD1Id",
    "repositoryId",
    "slug",
    "workers",
  ]);
  assert.equal(installation.accountId, env.CLOUDFLARE_ACCOUNT_ID);
  assert.equal(installation.repositoryId, env.GITHUB_REPOSITORY_ID);
  assert.equal(installation.slug, `fork-${env.GITHUB_REPOSITORY_ID}`);
  assert.equal(installation.documentsBucketName, names.bucket);
  assert.match(installation.authD1Id, /^[a-f0-9]{8}-[a-f0-9-]+$/);
  assert.match(installation.domainD1Id, /^[a-f0-9]{8}-[a-f0-9-]+$/);
  assert.deepEqual(
    installation.workers.map((row) => row.name).sort(),
    Object.values(names.workers).sort(),
  );
  assert.ok(
    installation.workers.every((row) => /^[a-f0-9]{32}$/.test(row.cloudId)),
  );
});
