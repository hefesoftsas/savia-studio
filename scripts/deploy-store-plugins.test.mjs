import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  deploymentConfig,
  deployArtifacts,
  deployStorePlugins,
  releaseArtifacts,
} from "./deploy-store-plugins.mjs";

test("private deployment config binds the selected D1 with existing Cloudflare credentials", () => {
  const env = {
    CLOUDFLARE_ACCOUNT_ID: "account",
    CLOUDFLARE_API_TOKEN: "private",
    CLOUDFLARE_DATABASE_ID: "database",
    SAVIA_DEPLOY_ENVIRONMENT: "preview",
  };
  const config = deploymentConfig(env, "one-run-secret");
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.equal(config.d1_databases[0].preview_database_id, "database");
  assert.equal(config.vars.DEPLOYMENT_SESSION, "one-run-secret");
  assert.ok(!JSON.stringify(config).includes('"private"'));
  assert.throws(
    () => deploymentConfig({ ...env, CLOUDFLARE_DATABASE_ID: "" }, "secret"),
    /CLOUDFLARE_DATABASE_ID/,
  );
  assert.throws(
    () =>
      deploymentConfig(
        { ...env, SAVIA_DEPLOY_ENVIRONMENT: "unknown" },
        "secret",
      ),
    /preview or production/,
  );
});

test("release folder packages configured sources and discovers ZIPs without tenant configuration", () => {
  const directory = mkdtempSync(join(tmpdir(), "savia-release-test-"));
  try {
    assert.deepEqual(releaseArtifacts(directory), []);
    writeFileSync(
      join(directory, "sources.json"),
      JSON.stringify({ ports: ["http-echo"] }),
    );
    const built = releaseArtifacts(directory);
    assert.equal(built.length, 1);
    assert.equal(built[0].manifest.id, "custom.http-echo");
    rmSync(join(directory, "sources.json"));
    assert.deepEqual(releaseArtifacts(directory), built);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Preview plugin deployment can exclude selected workspace scopes", () => {
  const env = {
    CLOUDFLARE_ACCOUNT_ID: "account",
    CLOUDFLARE_API_TOKEN: "private",
    CLOUDFLARE_DATABASE_ID: "database",
    SAVIA_DEPLOY_ENVIRONMENT: "preview",
    SAVIA_PREVIEW_STORE_EXCLUDED_TENANTS: "tenant:2, tenant:8",
  };
  assert.equal(
    deploymentConfig(env, "secret").vars.EXCLUDED_TENANTS,
    "tenant:2,tenant:8",
  );
  assert.throws(
    () =>
      deploymentConfig(
        { ...env, SAVIA_PREVIEW_STORE_EXCLUDED_TENANTS: "tenant:0" },
        "secret",
      ),
    /SAVIA_PREVIEW_STORE_EXCLUDED_TENANTS/,
  );
  assert.equal(
    deploymentConfig(
      { ...env, SAVIA_DEPLOY_ENVIRONMENT: "production" },
      "secret",
    ).vars.EXCLUDED_TENANTS,
    undefined,
  );
});

test("deploys and activates every release ZIP in all discovered workspaces", async () => {
  const directory = mkdtempSync(join(tmpdir(), "savia-deploy-test-"));
  const path = join(directory, "plugin.zip");
  writeFileSync(path, "fixture bytes");
  const calls = [];
  const artifacts = [
    { path, manifest: { id: "custom.demo", version: "1.0.0" } },
  ];
  try {
    const result = await deployArtifacts(
      artifacts,
      "http://127.0.0.1",
      "session",
      {
        log() {},
        fetch: async (url, init) => {
          calls.push({ url, init });
          assert.equal(init.headers.authorization, "Bearer session");
          return Response.json(
            url.endsWith("/tenants")
              ? { tenants: ["tenant:1", "tenant:2", "tenant:3"] }
              : { data: {} },
          );
        },
      },
    );
    assert.deepEqual(result, {
      plugins: 1,
      tenants: 3,
      installed: 1,
      optional: 0,
    });
    assert.equal(calls.filter(({ url }) => url.includes("/upload?")).length, 3);
    assert.equal(
      calls.filter(({ url }) => url.includes("/install?")).length,
      3,
    );
    assert.ok(calls.every(({ url }) => !url.includes("update=enabled")));
    await assert.rejects(
      deployArtifacts(artifacts, "http://127.0.0.1", "session", {
        log() {},
        fetch: async () =>
          Response.json({ error: "conflict" }, { status: 409 }),
      }),
      /HTTP 409/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("optional release plugins are uploaded but never auto-installed", async () => {
  const directory = mkdtempSync(join(tmpdir(), "savia-deploy-optional-"));
  const requiredPath = join(directory, "required.zip");
  const optionalPath = join(directory, "optional.zip");
  writeFileSync(requiredPath, "required bytes");
  writeFileSync(optionalPath, "optional bytes");
  const calls = [];
  const artifacts = [
    {
      path: requiredPath,
      manifest: { id: "custom.required", version: "1.0.0" },
    },
    {
      path: optionalPath,
      manifest: { id: "service.opportunities", version: "1.1.0" },
      optional: true,
    },
  ];
  try {
    const result = await deployArtifacts(
      artifacts,
      "http://127.0.0.1",
      "session",
      {
        log() {},
        fetch: async (url) => {
          calls.push(url);
          return Response.json(
            url.endsWith("/tenants") ? { tenants: ["tenant:1"] } : { data: {} },
          );
        },
      },
    );
    assert.deepEqual(result, {
      plugins: 2,
      tenants: 1,
      installed: 1,
      optional: 1,
    });
    assert.equal(calls.filter((url) => url.includes("/upload?")).length, 2);
    const installs = calls.filter((url) => url.includes("/install?"));
    assert.equal(installs.length, 1);
    assert.ok(installs[0].includes("custom.required"));
    assert.ok(!installs.some((url) => url.includes("service.opportunities")));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("sources.json rejects a port listed as required and optional", () => {
  const directory = mkdtempSync(join(tmpdir(), "savia-release-overlap-"));
  try {
    writeFileSync(
      join(directory, "sources.json"),
      JSON.stringify({ ports: ["http-echo"], optional: ["http-echo"] }),
    );
    assert.throws(() => releaseArtifacts(directory), /required and optional/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
test("release ZIP dependency ordering rejects cycles and duplicate plugin IDs", async () => {
  const { execFileSync } = await import("node:child_process");
  const directory = mkdtempSync(join(tmpdir(), "savia-release-order-"));
  const manifestPath = join(directory, "savia-extension.json");
  function zip(name, id, requires) {
    writeFileSync(
      manifestPath,
      JSON.stringify({ id, requires, version: "1.0.0" }),
    );
    execFileSync("zip", ["-q", "-j", join(directory, name), manifestPath]);
  }
  try {
    zip("a.zip", "custom.app", ["custom.base"]);
    zip("z.zip", "custom.base", []);
    assert.deepEqual(
      releaseArtifacts(directory).map(({ manifest }) => manifest.id),
      ["custom.base", "custom.app"],
    );
    zip("duplicate.zip", "custom.base", []);
    assert.throws(
      () => releaseArtifacts(directory),
      /Multiple deployment ZIPs/,
    );
    rmSync(join(directory, "duplicate.zip"));
    zip("z.zip", "custom.base", ["custom.app"]);
    assert.throws(
      () => releaseArtifacts(directory),
      /Circular plugin dependency/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("upload conflicts identify the immutable plugin version and tenant", async () => {
  const directory = mkdtempSync(join(tmpdir(), "savia-deploy-conflict-"));
  const path = join(directory, "customer-portal.zip");
  writeFileSync(path, "plugin bytes");
  const artifacts = [
    {
      path,
      manifest: { id: "service.customer-portal", version: "1.1.1" },
    },
  ];
  const calls = [];
  try {
    await assert.rejects(
      deployArtifacts(artifacts, "http://127.0.0.1", "session", {
        log() {},
        fetch: async (url) => {
          calls.push(url);
          return url.endsWith("/tenants")
            ? Response.json({ tenants: ["tenant:0"] })
            : Response.json(
                { error: "Esta versión ya existe con otro contenido." },
                { status: 409 },
              );
        },
      }),
      /service\.customer-portal@1\.1\.1.*tenant:0.*HTTP 409/,
    );
    assert.equal(calls.length, 2);
    assert.ok(calls[1].includes("/upload?tenant=tenant%3A0"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Preview preserves newer optional catalog versions without uploading or installing", async () => {
  const directory = mkdtempSync(join(tmpdir(), "savia-deploy-newer-optional-"));
  const path = join(directory, "optional.zip");
  writeFileSync(path, "plugin bytes");
  const calls = [];
  try {
    const result = await deployArtifacts(
      [
        {
          path,
          manifest: { id: "service.opportunities", version: "1.2.0" },
          optional: true,
        },
      ],
      "http://127.0.0.1",
      "session",
      {
        preserveNewerOptional: true,
        log() {},
        fetch: async (url, init) => {
          calls.push({ url, init });
          if (url.endsWith("/tenants"))
            return Response.json({ tenants: ["tenant:1"] });
          if (url.includes("/catalog?"))
            return Response.json({
              data: [
                {
                  manifest: { id: "service.opportunities", version: "1.3.0" },
                  version: "1.3.0",
                },
                {
                  manifest: { id: "service.opportunities", version: "1.9.0" },
                  version: "1.9.0",
                },
                {
                  manifest: {
                    id: "service.opportunities",
                    version: "1.10.0",
                  },
                  version: "1.10.0",
                },
              ],
            });
          return Response.json({ data: {} });
        },
      },
    );
    assert.deepEqual(result, {
      plugins: 1,
      tenants: 1,
      installed: 0,
      optional: 1,
    });
    assert.equal(calls.filter(({ url }) => url.includes("/catalog?")).length, 1);
    assert.equal(calls.filter(({ url }) => url.includes("/upload?")).length, 0);
    assert.equal(
      calls.filter(({ url }) => url.includes("/install?")).length,
      0,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Preview reuses an exact required catalog artifact and still installs it", async () => {
  const directory = mkdtempSync(join(tmpdir(), "savia-deploy-identical-"));
  const path = join(directory, "required.zip");
  writeFileSync(path, "identical plugin bytes");
  const sha256 = createHash("sha256").update(readFileSync(path)).digest("hex");
  const calls = [];
  const logs = [];
  try {
    const result = await deployArtifacts(
      [
        {
          path,
          manifest: { id: "custom.required", version: "1.2.0" },
        },
      ],
      "http://127.0.0.1",
      "session-secret",
      {
        preserveNewerOptional: true,
        log: (message) => logs.push(message),
        fetch: async (url, init) => {
          calls.push({ url, init });
          if (url.endsWith("/tenants"))
            return Response.json({ tenants: ["tenant:1"] });
          if (url.includes("/catalog?"))
            return Response.json({
              data: [
                {
                  manifest: { id: "custom.required", version: "1.2.0" },
                  version: "1.2.0",
                  sha256,
                },
              ],
            });
          return Response.json({ data: { version: "1.2.0" } });
        },
      },
    );

    assert.deepEqual(result, {
      plugins: 1,
      tenants: 1,
      installed: 1,
      optional: 0,
    });
    assert.equal(
      calls.filter(({ url }) => url.includes("/catalog?")).length,
      1,
    );
    assert.equal(calls.filter(({ url }) => url.includes("/upload?")).length, 0);
    assert.equal(calls.filter(({ url }) => url.includes("/install?")).length, 1);
    assert.ok(!logs.join("\n").includes("session-secret"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Preview uploads a legacy exact-version row without a trustworthy digest", async () => {
  const directory = mkdtempSync(join(tmpdir(), "savia-deploy-legacy-digest-"));
  const path = join(directory, "required.zip");
  writeFileSync(path, "legacy plugin bytes");
  const calls = [];
  try {
    await deployArtifacts(
      [{ path, manifest: { id: "custom.required", version: "1.2.0" } }],
      "http://127.0.0.1",
      "session",
      {
        preserveNewerOptional: true,
        log() {},
        fetch: async (url) => {
          calls.push(url);
          if (url.endsWith("/tenants"))
            return Response.json({ tenants: ["tenant:1"] });
          if (url.includes("/catalog?"))
            return Response.json({
              data: [
                {
                  manifest: { id: "custom.required", version: "1.2.0" },
                  version: "1.2.0",
                },
              ],
            });
          return Response.json({ data: { version: "1.2.0" } });
        },
      },
    );

    assert.equal(calls.filter((url) => url.includes("/upload?")).length, 1);
    assert.equal(calls.filter((url) => url.includes("/install?")).length, 1);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Preview rejects a newer required catalog version before any writes", async () => {
  const directory = mkdtempSync(join(tmpdir(), "savia-deploy-newer-required-"));
  const path = join(directory, "required.zip");
  writeFileSync(path, "plugin bytes");
  const calls = [];
  try {
    await assert.rejects(
      deployArtifacts(
        [
          {
            path,
            manifest: { id: "custom.required", version: "1.2.0" },
          },
        ],
        "http://127.0.0.1",
        "session",
        {
          preserveNewerOptional: true,
          log() {},
          fetch: async (url) => {
            calls.push(url);
            if (url.endsWith("/tenants"))
              return Response.json({ tenants: ["tenant:1", "tenant:2"] });
            if (url.includes("/catalog?tenant=tenant%3A1"))
              return Response.json({ data: [] });
            if (url.includes("/catalog?tenant=tenant%3A2"))
              return Response.json({
                data: [
                  {
                    manifest: { id: "custom.required", version: "1.3.0" },
                    version: "1.3.0",
                  },
                ],
              });
            return Response.json({ data: {} });
          },
        },
      ),
      /Newer required plugin custom\.required@1\.3\.0.*tenant:2/,
    );
    assert.equal(calls.filter((url) => url.includes("/upload?")).length, 0);
    assert.equal(calls.filter((url) => url.includes("/install?")).length, 0);
    assert.equal(calls.filter((url) => url.includes("/catalog?")).length, 2);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("same-version content conflicts still fail with Preview preservation enabled", async () => {
  const directory = mkdtempSync(join(tmpdir(), "savia-deploy-same-version-"));
  const path = join(directory, "optional.zip");
  writeFileSync(path, "different plugin bytes");
  const calls = [];
  try {
    await assert.rejects(
      deployArtifacts(
        [
          {
            path,
            manifest: { id: "service.opportunities", version: "1.3.0" },
            optional: true,
          },
        ],
        "http://127.0.0.1",
        "session",
        {
          preserveNewerOptional: true,
          log() {},
          fetch: async (url) => {
            calls.push(url);
            if (url.endsWith("/tenants"))
              return Response.json({ tenants: ["tenant:1"] });
            if (url.includes("/catalog?"))
              return Response.json({
                data: [
                  {
                    manifest: {
                      id: "service.opportunities",
                      version: "1.3.0",
                    },
                    version: "1.3.0",
                    sha256: "a".repeat(64),
                  },
                ],
              });
            return Response.json(
              { error: "same version has different content" },
              { status: 409 },
            );
          },
        },
      ),
      /service\.opportunities@1\.3\.0.*tenant:1.*HTTP 409/,
    );
    assert.equal(calls.filter((url) => url.includes("/upload?")).length, 1);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Preview opt-in is rejected outside Preview", async () => {
  await assert.rejects(
    deployStorePlugins({
      SAVIA_DEPLOY_ENVIRONMENT: "production",
      SAVIA_PLUGIN_PRESERVE_NEWER_OPTIONAL: "true",
    }),
    /only allowed in Preview/,
  );
});

test("pinned prebuilt archives stay optional and fail closed on drift", () => {
  const directory = mkdtempSync(join(tmpdir(), "savia-catalog-test-"));
  try {
    const sources = join(directory, "sources.json");
    writeFileSync(sources, JSON.stringify({ ports: ["http-echo"] }));
    const [example] = releaseArtifacts(directory);
    const bytes = readFileSync(example.path);
    rmSync(example.path);
    rmSync(sources);
    const catalog = join(directory, "catalog-only");
    mkdirSync(catalog);
    const entry = {
      file: "example.zip",
      id: example.manifest.id,
      version: example.manifest.version,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
    const archive = join(catalog, entry.file);
    writeFileSync(archive, bytes);
    const save = (items) =>
      writeFileSync(join(catalog, "manifest.json"), JSON.stringify(items));
    assert.throws(() => releaseArtifacts(directory), /Missing optional/);
    save([entry]);
    const [item] = releaseArtifacts(directory);
    assert.equal(item.path, archive);
    assert.equal(item.optional, true);
    save([{ ...entry, file: "../example.zip" }]);
    assert.throws(() => releaseArtifacts(directory), /Invalid optional/);
    save([{ ...entry, version: "9.0.0" }]);
    assert.throws(() => releaseArtifacts(directory), /identity/);
    save([entry]);
    writeFileSync(archive, "truncated");
    assert.throws(() => releaseArtifacts(directory), /checksum/);
    rmSync(archive);
    assert.throws(() => releaseArtifacts(directory), /Incomplete optional/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
