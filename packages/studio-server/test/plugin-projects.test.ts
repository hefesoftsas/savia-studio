import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { createStudioApp } from "../src/index";
import { parsePluginStoreZip } from "../src/plugin-store";
import { migrationStatements } from "./migration-statements";
import {
  createDraftPatch,
  fingerprint,
} from "@savia/studio-shared/plugin-draft-diff";
import { makeRevision, MAX_DIFF_DEPTH } from "../src/plugin-project-revisions";

let platform: Awaited<
  ReturnType<typeof getPlatformProxy<{ DB: D1Database; POC_LOCAL: string }>>
>;

const encoder = new TextEncoder();
const MIB = 1024 * 1024;

function largeSourceFixture() {
  const entry = `/*${"e".repeat(1_200_000)}*/\nexport function Plugin() { return <main>Large draft</main>; }`;
  const originalModule = `/*${"o".repeat(1_100_000)}*/\nexport function Original() { return <main>Original source</main>; }`;
  const originalSource = JSON.stringify({
    "packages/large-plugin/src/plugin.tsx": originalModule,
  });
  return { entry, originalModule, originalSource };
}

function byteLength(value: string): number {
  return encoder.encode(value).byteLength;
}

function zip(files: Array<[string, string]>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [filename, value] of files) {
    const name = encoder.encode(filename);
    const data = encoder.encode(value);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, data);
    const directory = new DataView(new ArrayBuffer(46));
    directory.setUint32(0, 0x02014b50, true);
    directory.setUint16(4, 20, true);
    directory.setUint16(6, 20, true);
    directory.setUint32(20, data.length, true);
    directory.setUint32(24, data.length, true);
    directory.setUint16(28, name.length, true);
    directory.setUint32(42, offset, true);
    central.push(new Uint8Array(directory.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((total, part) => total + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  const result = new Uint8Array(offset + size + 22);
  let cursor = 0;
  for (const part of [...chunks, ...central, new Uint8Array(end.buffer)]) {
    result.set(part, cursor);
    cursor += part.length;
  }
  return result;
}

const manifest = JSON.stringify({
  format: "savia.extension",
  formatVersion: 1,
  id: "custom.project-test",
  version: "1.0.0",
  label: "Project test",
  description: "Test plugin.",
  requires: [],
  apiVersion: 1,
});

function app(tenant: string, principalId: string, canManageExtension = true) {
  return createStudioApp(tenant, {
    seedObjects: [],
    principalId,
    canManageExtension: () => canManageExtension,
  });
}

async function request(
  tenant: string,
  principalId: string,
  path: string,
  method = "GET",
  body?: unknown,
) {
  const response = await app(tenant, principalId).request(
    `http://localhost${path}`,
    {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    platform.env,
  );
  return { status: response.status, body: (await response.json()) as any };
}

async function seedEditorExtensionInstallation(
  tenant: string,
  principalId: string,
  installationId: string,
  sha256: string,
) {
  const objectKey = `plugin-editor/${tenant}/${principalId}/artifacts/${sha256}.vsix`;
  const metadata = {
    id: "Acme.example",
    publisher: "Acme",
    name: "example",
    version: "1.0.0",
    sha256,
    license: "MIT",
    compressedBytes: 1,
    expandedBytes: 2,
    dependencies: [],
    compatibility: { supported: true, reason: null },
  };
  await platform.env.FILES.put(objectKey, new Uint8Array([1]));
  await platform.env.DB.prepare(
    `INSERT INTO plugin_editor_extension_artifacts
     (tenant_id,principal_id,sha256,object_key,compressed_bytes,expanded_bytes,created_at,reference_count)
     VALUES(?,?,?,?,?,?,?,1)`,
  )
    .bind(
      tenant,
      principalId,
      sha256,
      objectKey,
      1,
      2,
      new Date().toISOString(),
    )
    .run();
  await platform.env.DB.prepare(
    `INSERT INTO plugin_editor_extension_installations
     (id,tenant_id,principal_id,publisher,name,version,sha256,metadata_json,source,object_key,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  )
    .bind(
      installationId,
      tenant,
      principalId,
      metadata.publisher,
      metadata.name,
      metadata.version,
      sha256,
      JSON.stringify(metadata),
      "vsix",
      objectKey,
      new Date().toISOString(),
    )
    .run();
  return { installationId, sha256 };
}

beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  for (const filename of readdirSync("migrations")
    .filter((name) => name.endsWith(".sql"))
    .sort())
    for (const statement of migrationStatements(
      readFileSync(`migrations/${filename}`, "utf8"),
    ))
      await platform.env.DB.prepare(statement).run();
});

afterAll(async () => {
  await platform?.dispose();
});

describe("durable plugin projects and release source", () => {
  const projectId = "10f31e69-9889-4cf2-920c-0d9cce070691";
  const files = {
    "entry.tsx": "export default (",
    "savia-extension.json": "{ invalid draft json",
    "store.json": "{",
    "preview.json": "{}",
  };

  it("scopes projects by tenant and principal and enforces version CAS", async () => {
    const first = await request(
      "projects-a",
      "principal-a",
      `/api/plugin-projects/${projectId}`,
      "PUT",
      {
        files,
        history: [{ role: "user", content: "Create a panel" }],
        version: 0,
      },
    );
    expect(first.status).toBe(200);
    expect(first.body.data.version).toBe(1);
    expect(first.body.data.files).toEqual(files);
    expect(first.body.data.editorExtensions).toEqual([]);
    const legacyPayloadProject = await request(
      "projects-a",
      "principal-a",
      `/api/plugin-projects/${projectId}`,
    );
    expect(legacyPayloadProject.body.data.editorExtensions).toEqual([]);

    const next = await request(
      "projects-a",
      "principal-a",
      `/api/plugin-projects/${projectId}`,
      "PUT",
      {
        files: { ...files, "entry.tsx": "// saved again" },
        history: [],
        editorExtensions: ["savia.formatter", "savia.react-snippets"],
        version: 1,
      },
    );
    expect(next.status).toBe(200);
    expect(next.body.data.version).toBe(2);
    expect(next.body.data.editorExtensions).toEqual([
      "savia.formatter",
      "savia.react-snippets",
    ]);
    const loaded = await request(
      "projects-a",
      "principal-a",
      `/api/plugin-projects/${projectId}`,
    );
    expect(loaded.body.data.editorExtensions).toEqual([
      "savia.formatter",
      "savia.react-snippets",
    ]);

    const unknownExtension = await request(
      "projects-a",
      "principal-a",
      `/api/plugin-projects/${projectId}`,
      "PUT",
      {
        files,
        history: [],
        editorExtensions: ["unknown.extension"],
        version: 2,
      },
    );
    expect(unknownExtension.status).toBe(422);
    const duplicateExtension = await request(
      "projects-a",
      "principal-a",
      `/api/plugin-projects/${projectId}`,
      "PUT",
      {
        files,
        history: [],
        editorExtensions: ["savia.formatter", "savia.formatter"],
        version: 2,
      },
    );
    expect(duplicateExtension.status).toBe(422);

    const stale = await request(
      "projects-a",
      "principal-a",
      `/api/plugin-projects/${projectId}`,
      "PUT",
      {
        files,
        history: [],
        version: 1,
      },
    );
    expect(stale.status).toBe(409);
    expect(
      (await request("projects-a", "principal-b", "/api/plugin-projects")).body
        .data,
    ).toEqual([]);
    expect(
      (await request("projects-b", "principal-a", "/api/plugin-projects")).body
        .data,
    ).toEqual([]);
    expect(
      (
        await request(
          "projects-a",
          "principal-b",
          `/api/plugin-projects/${projectId}`,
        )
      ).status,
    ).toBe(404);
  });

  it("persists owned installed extension digests and keeps project saves CAS-protected", async () => {
    const tenant = "project-editor-refs";
    const principalId = "owner";
    const projectId = "a3e6b43c-3cf0-4d3b-91fb-f5b3a087d001";
    const reference = await seedEditorExtensionInstallation(
      tenant,
      principalId,
      "0012b7b8-63c6-4bc0-b250-a635f708c001",
      "a".repeat(64),
    );
    const projectFiles = {
      "entry.tsx": "export default () => <main />;",
      "savia-extension.json": "{ invalid draft json",
      "store.json": "{}",
      "preview.json": "{}",
    };
    const saved = await request(
      tenant,
      principalId,
      `/api/plugin-projects/${projectId}`,
      "PUT",
      {
        files: projectFiles,
        history: [],
        version: 0,
        installedEditorExtensions: [reference],
      },
    );
    expect(saved.status).toBe(200);
    expect(saved.body.data.installedEditorExtensions).toEqual([reference]);

    const loaded = await request(
      tenant,
      principalId,
      `/api/plugin-projects/${projectId}`,
    );
    expect(loaded.status).toBe(200);
    expect(loaded.body.data.installedEditorExtensions).toEqual([reference]);

    const staleSave = await request(
      tenant,
      principalId,
      `/api/plugin-projects/${projectId}`,
      "PUT",
      {
        files: projectFiles,
        history: [],
        version: 0,
        installedEditorExtensions: [reference],
      },
    );
    expect(staleSave.status).toBe(409);
    expect(
      (await request(tenant, principalId, `/api/plugin-projects/${projectId}`))
        .body.data.version,
    ).toBe(1);
  });

  it("rejects foreign-scope installations and digest mismatches in project references", async () => {
    const tenant = "project-editor-ref-scope";
    const principalId = "owner";
    const own = await seedEditorExtensionInstallation(
      tenant,
      principalId,
      "0012b7b8-63c6-4bc0-b250-a635f708c002",
      "b".repeat(64),
    );
    const foreignTenant = await seedEditorExtensionInstallation(
      "project-editor-ref-other-tenant",
      principalId,
      "0012b7b8-63c6-4bc0-b250-a635f708c003",
      "c".repeat(64),
    );
    const foreignPrincipal = await seedEditorExtensionInstallation(
      tenant,
      "another-owner",
      "0012b7b8-63c6-4bc0-b250-a635f708c004",
      "d".repeat(64),
    );
    const projectFiles = {
      "entry.tsx": "draft",
      "savia-extension.json": "{}",
      "store.json": "{}",
      "preview.json": "{}",
    };
    for (const [projectId, reference] of [
      ["b3e6b43c-3cf0-4d3b-91fb-f5b3a087d001", foreignTenant],
      ["c3e6b43c-3cf0-4d3b-91fb-f5b3a087d001", foreignPrincipal],
      [
        "d3e6b43c-3cf0-4d3b-91fb-f5b3a087d001",
        { ...own, sha256: "e".repeat(64) },
      ],
    ] as const) {
      const result = await request(
        tenant,
        principalId,
        `/api/plugin-projects/${projectId}`,
        "PUT",
        {
          files: projectFiles,
          history: [],
          version: 0,
          installedEditorExtensions: [reference],
        },
      );
      expect(result.status).toBe(422);
      expect(
        await platform.env.DB.prepare(
          "SELECT 1 FROM plugin_authoring_projects WHERE tenant_id=? AND principal_id=? AND id=?",
        )
          .bind(tenant, principalId, projectId)
          .first(),
      ).toBeNull();
    }
  });

  it("blocks uninstall while a project references an installation, then allows it after removal", async () => {
    const tenant = "project-editor-ref-uninstall";
    const principalId = "owner";
    const projectId = "e3e6b43c-3cf0-4d3b-91fb-f5b3a087d001";
    const reference = await seedEditorExtensionInstallation(
      tenant,
      principalId,
      "0012b7b8-63c6-4bc0-b250-a635f708c005",
      "f".repeat(64),
    );
    const projectFiles = {
      "entry.tsx": "draft",
      "savia-extension.json": "{}",
      "store.json": "{}",
      "preview.json": "{}",
    };
    const saved = await request(
      tenant,
      principalId,
      `/api/plugin-projects/${projectId}`,
      "PUT",
      {
        files: projectFiles,
        history: [],
        version: 0,
        installedEditorExtensions: [reference],
      },
    );
    expect(saved.status).toBe(200);

    const uninstall = () =>
      app(tenant, principalId).request(
        `http://localhost/api/plugin-editor-extensions/installed/${reference.installationId}`,
        { method: "DELETE" },
        platform.env,
      );
    const blocked = await uninstall();
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toEqual({
      error: "Extension is referenced by projects.",
      projectIds: [projectId],
    });

    const unpinned = await request(
      tenant,
      principalId,
      `/api/plugin-projects/${projectId}`,
      "PUT",
      {
        files: projectFiles,
        history: [],
        version: 1,
        installedEditorExtensions: [],
      },
    );
    expect(unpinned.status).toBe(200);
    expect(unpinned.body.data.installedEditorExtensions).toEqual([]);
    expect((await uninstall()).status).toBe(204);
  });

  it("denies unauthenticated and non-admin project access", async () => {
    const unauthenticated = await createStudioApp("projects-auth", {
      seedObjects: [],
    }).request("http://localhost/api/plugin-projects", {}, platform.env);
    expect(unauthenticated.status).toBe(401);
    const denied = await createStudioApp("projects-auth", {
      seedObjects: [],
      principalId: "reader",
      canManageExtension: () => false,
    }).request("http://localhost/api/plugin-projects", {}, platform.env);
    expect(denied.status).toBe(403);
  });

  it("deletes only the owner's current project version", async () => {
    const id = "c6f5482c-307b-4caf-8cf6-d4bc7adbb561";
    const saved = await request(
      "project-delete",
      "owner",
      `/api/plugin-projects/${id}`,
      "PUT",
      {
        files,
        history: [],
        version: 0,
      },
    );
    expect(saved.status).toBe(200);
    const otherOwner = await app("project-delete", "other").request(
      `http://localhost/api/plugin-projects/${id}?version=1`,
      { method: "DELETE" },
      platform.env,
    );
    expect(otherOwner.status).toBe(404);
    const stale = await app("project-delete", "owner").request(
      `http://localhost/api/plugin-projects/${id}?version=2`,
      { method: "DELETE" },
      platform.env,
    );
    expect(stale.status).toBe(409);
    const removed = await app("project-delete", "owner").request(
      `http://localhost/api/plugin-projects/${id}?version=1`,
      { method: "DELETE" },
      platform.env,
    );
    expect(removed.status).toBe(204);
    expect(
      (await request("project-delete", "owner", `/api/plugin-projects/${id}`))
        .status,
    ).toBe(404);
  });

  it("round-trips large original sources in draft storage below the D1 row limit", async () => {
    const id = "e684bf6d-ab86-42e5-ae84-2f1a3fd0b2cb";
    const { entry, originalSource } = largeSourceFixture();
    expect(byteLength(entry)).toBeGreaterThan(1_200_000);
    expect(byteLength(entry)).toBeLessThan(2 * MIB);
    expect(byteLength(originalSource)).toBeGreaterThan(1_100_000);
    expect(byteLength(originalSource)).toBeLessThan(2 * MIB);
    const draftFiles = {
      "entry.tsx": entry,
      "savia-extension.json": manifest,
      "store.json": "{}",
      "preview.json": "{}",
      "original-source.json": originalSource,
    };

    const saved = await request(
      "large-draft",
      "owner",
      `/api/plugin-projects/${id}`,
      "PUT",
      { files: draftFiles, history: [], version: 0 },
    );
    expect(saved.status, JSON.stringify(saved.body).slice(0, 500)).toBe(200);
    expect(saved.body.data.files).toEqual(draftFiles);
    const stored = await platform.env.DB.prepare(
      "SELECT files FROM plugin_authoring_projects WHERE tenant_id=? AND principal_id=? AND id=?",
    )
      .bind("large-draft", "owner", id)
      .first<{ files: string }>();
    expect(stored).toBeTruthy();
    expect(byteLength(stored!.files)).toBeLessThan(1_800_000);

    const loaded = await request(
      "large-draft",
      "owner",
      `/api/plugin-projects/${id}`,
    );
    expect(loaded.status).toBe(200);
    expect(loaded.body.data.files).toEqual(draftFiles);

    const updatedFiles = {
      ...draftFiles,
      "entry.tsx": `${entry}\n// updated draft`,
    };
    const updated = await request(
      "large-draft",
      "owner",
      `/api/plugin-projects/${id}`,
      "PUT",
      { files: updatedFiles, history: [], version: 1 },
    );
    expect(updated.status, JSON.stringify(updated.body).slice(0, 500)).toBe(
      200,
    );
    expect(updated.body.data.files).toEqual(updatedFiles);
    const reloaded = await request(
      "large-draft",
      "owner",
      `/api/plugin-projects/${id}`,
    );
    expect(reloaded.status).toBe(200);
    expect(reloaded.body.data.files).toEqual(updatedFiles);
  });

  it("recovers editable compiled entry alongside original source archive", async () => {
    const entry = "export function render(el) { el.textContent = 'compiled'; }";
    const originalSource = JSON.stringify({
      "packages/service-demo/src/admin.tsx":
        "export function Screen() { return <main>Original</main>; }",
      "packages/service-demo/src/admin.css": ".screen { color: red; }",
    });
    const parsed = await parsePluginStoreZip(
      zip([
        ["savia-extension.json", manifest],
        ["dist/plugin.js", entry],
        ["src/original-source.json", originalSource],
      ]),
    );
    expect(parsed.sourceFiles?.["entry.tsx"]).toBe(entry);
    expect(parsed.sourceFiles?.["original-source.json"]).toBe(originalSource);
    expect(parsed.sourceFiles?.["savia-extension.json"]).toContain(
      "project-test",
    );
    expect(parsed.sourceFiles?.["store.json"]).toContain("savia.store");
  });

  it("rejects malformed or unsafe original source archives", async () => {
    for (const originalSource of [
      "not json",
      JSON.stringify({ "../secret.ts": "export const secret = 1;" }),
      JSON.stringify({ "packages/demo/entry.md": "not source" }),
    ])
      await expect(
        parsePluginStoreZip(
          zip([
            ["savia-extension.json", manifest],
            ["dist/plugin.js", "export function render() {}"],
            ["src/original-source.json", originalSource],
          ]),
        ),
      ).rejects.toThrow();
  });

  it("stores source with the artifact and returns it only for releases that have it", async () => {
    const sourceZip = zip([
      ["savia-extension.json", manifest],
      ["dist/plugin.js", "export function render() {}"],
      [
        "src/entry.tsx",
        "export function Plugin() { return <main>Saved source</main>; }",
      ],
      ["src/preview.json", '{"collections":{},"settings":{}}'],
      // Keep the shared fixture in sync with the hosted compatibility patch.
      // prettier-ignore
      [
        "src/original-source.json",
        JSON.stringify({
          "packages/service-demo/src/admin.tsx": "export function Screen() {}",
        }),
      ],
    ]);
    const parsed = await parsePluginStoreZip(sourceZip);
    expect(parsed.sourceFiles?.["entry.tsx"]).toContain("Saved source");
    const form = new FormData();
    form.set(
      "file",
      new File([sourceZip as BlobPart], "source.zip", {
        type: "application/zip",
      }),
    );
    const sourceApp = app("source-tenant", "admin");
    const uploaded = await sourceApp.request(
      "http://localhost/api/plugin-store/upload",
      { method: "POST", body: form },
      platform.env,
    );
    expect(uploaded.status).toBe(200);
    const installed = await sourceApp.request(
      "http://localhost/api/extensions/custom.project-test/install",
      { method: "POST", headers: { "content-type": "application/json" } },
      platform.env,
    );
    expect(installed.status).toBe(200);
    const entry = await sourceApp.request(
      "http://localhost/api/plugin-store/custom.project-test/entry",
      {},
      platform.env,
    );
    expect(entry.status).toBe(200);
    expect(await entry.text()).toContain("export function render()");
    const recovered = await sourceApp.request(
      "http://localhost/api/plugin-store/custom.project-test/source?version=1.0.0",
      {},
      platform.env,
    );
    expect(recovered.status).toBe(200);
    const recoveredBody = (await recovered.json()) as any;
    expect(recoveredBody.data.synthesized).toBe(false);
    expect(recoveredBody.data.files["entry.tsx"]).toContain("Saved source");
    expect(recoveredBody.data.files["original-source.json"]).toContain(
      "service-demo/src/admin.tsx",
    );

    const changedSourceZip = zip([
      ["savia-extension.json", manifest],
      ["dist/plugin.js", "export function render() {}"],
      [
        "src/entry.tsx",
        "export function Plugin() { return <main>Changed</main>; }",
      ],
      ["src/preview.json", '{"collections":{},"settings":{}}'],
    ]);
    const changedForm = new FormData();
    changedForm.set(
      "file",
      new File([changedSourceZip as BlobPart], "changed.zip"),
    );
    const changed = await sourceApp.request(
      "http://localhost/api/plugin-store/upload",
      { method: "POST", body: changedForm },
      platform.env,
    );
    expect(changed.status).toBe(409);

    const oldZip = zip([
      [
        "savia-extension.json",
        JSON.stringify({ ...JSON.parse(manifest), id: "custom.old-project" }),
      ],
      ["dist/plugin.js", "export function render() {}"],
    ]);
    const oldForm = new FormData();
    oldForm.set("file", new File([oldZip as BlobPart], "old.zip"));
    const oldUpload = await sourceApp.request(
      "http://localhost/api/plugin-store/upload",
      { method: "POST", body: oldForm },
      platform.env,
    );
    expect(oldUpload.status).toBe(200);
    const oldSource = await sourceApp.request(
      "http://localhost/api/plugin-store/custom.old-project/source?version=1.0.0",
      {},
      platform.env,
    );
    expect(oldSource.status).toBe(200);
    const oldBody = (await oldSource.json()) as {
      data: { files: Record<string, string>; synthesized?: boolean };
    };
    expect(oldBody.data.synthesized).toBe(true);
    expect(oldBody.data.files["savia-extension.json"]).toContain(
      "custom.old-project",
    );

    const compiledEntry = `/* ${"legacy compiled bundle ".repeat(6000)} */\nexport function render() {}`;
    expect(new TextEncoder().encode(compiledEntry).byteLength).toBeGreaterThan(
      100 * 1024,
    );
    const compiledZip = zip([
      [
        "savia-extension.json",
        JSON.stringify({
          ...JSON.parse(manifest),
          id: "custom.compiled-project",
        }),
      ],
      ["dist/plugin.js", compiledEntry],
    ]);
    const compiledForm = new FormData();
    compiledForm.set(
      "file",
      new File([compiledZip as BlobPart], "compiled.zip"),
    );
    expect(
      (
        await sourceApp.request(
          "http://localhost/api/plugin-store/upload",
          { method: "POST", body: compiledForm },
          platform.env,
        )
      ).status,
    ).toBe(200);
    const compiledSource = await sourceApp.request(
      "http://localhost/api/plugin-store/custom.compiled-project/source?version=1.0.0",
      {},
      platform.env,
    );
    expect(compiledSource.status).toBe(200);
    const compiledBody = (await compiledSource.json()) as {
      data: {
        files: Record<string, string>;
        synthesized?: boolean;
        sourceKind?: string;
      };
    };
    expect(compiledBody.data.synthesized).toBe(true);
    expect(compiledBody.data.sourceKind).toBe("compiled");
    expect(compiledBody.data.files["entry.tsx"]).toBe(compiledEntry);
    expect(compiledBody.data.files["entry.tsx"]).not.toContain("Counter:");

    const disabled = await sourceApp.request(
      "http://localhost/api/extensions/custom.project-test",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      },
      platform.env,
    );
    expect(disabled.status).toBe(200);
    const removed = await sourceApp.request(
      "http://localhost/api/plugin-store/custom.project-test?version=1.0.0",
      { method: "DELETE" },
      platform.env,
    );
    expect(removed.status).toBe(200);
    const deletedSource = await sourceApp.request(
      "http://localhost/api/plugin-store/custom.project-test/source?version=1.0.0",
      {},
      platform.env,
    );
    expect(deletedSource.status).toBe(404);
  });

  it("stores and dedupes large original-source archives without exceeding D1 row limits", async () => {
    const tenant = "large-store-source";
    const { entry, originalModule, originalSource } = largeSourceFixture();
    const largeManifest = JSON.stringify({
      ...JSON.parse(manifest),
      id: "custom.large-source",
    });
    const makeZip = (sourceArchive: string) =>
      zip([
        ["savia-extension.json", largeManifest],
        ["dist/plugin.js", "export function render() {}"],
        ["src/entry.tsx", entry],
        ["src/preview.json", "{}"],
        ["src/original-source.json", sourceArchive],
      ]);
    const sourceZip = makeZip(originalSource);
    expect(byteLength(entry)).toBeGreaterThan(1_200_000);
    expect(byteLength(originalSource)).toBeGreaterThan(1_100_000);

    const upload = async (archive: Uint8Array) => {
      const form = new FormData();
      form.set(
        "file",
        new File([archive as BlobPart], "large-source.zip", {
          type: "application/zip",
        }),
      );
      return app(tenant, "admin").request(
        "http://localhost/api/plugin-store/upload",
        { method: "POST", body: form },
        platform.env,
      );
    };

    const first = await upload(sourceZip);
    expect(first.status, (await first.text()).slice(0, 500)).toBe(200);
    const duplicate = await upload(sourceZip);
    expect(duplicate.status).toBe(200);
    expect(((await duplicate.json()) as any).data.deduped).toBe(true);

    const stored = await platform.env.DB.prepare(
      "SELECT files FROM plugin_store_sources WHERE tenant_id=? AND id=? AND version=?",
    )
      .bind(tenant, "custom.large-source", "1.0.0")
      .first<{ files: string }>();
    expect(stored).toBeTruthy();
    expect(byteLength(stored!.files)).toBeLessThan(1_800_000);

    const recovered = await app(tenant, "admin").request(
      "http://localhost/api/plugin-store/custom.large-source/source?version=1.0.0",
      {},
      platform.env,
    );
    expect(recovered.status).toBe(200);
    const recoveredBody = (await recovered.json()) as any;
    expect(recoveredBody.data.files["entry.tsx"]).toBe(entry);
    expect(recoveredBody.data.files["original-source.json"]).toBe(
      originalSource,
    );
    expect(
      JSON.parse(recoveredBody.data.files["original-source.json"])[
        "packages/large-plugin/src/plugin.tsx"
      ],
    ).toBe(originalModule);

    const changedOriginal = makeZip(
      originalSource.replace("Original source", "Changed original"),
    );
    expect((await upload(changedOriginal)).status).toBe(409);
  });

  it("round-trips repeated embedded font data within the D1 source budget", async () => {
    // Deterministic, high-entropy data models a bundled font shared with its source.
    const randomBytes = Buffer.alloc(750_000);
    let state = 0x5a17c9e3;
    for (let i = 0; i < randomBytes.length; i++) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      randomBytes[i] = state & 255;
    }
    const font = randomBytes.toString("base64");
    const entry = `export const font = "data:font/woff2;base64,${font}";\nexport function Plugin() { return <main>Font</main>; }`;
    const originalModule = `export const font = "data:font/woff2;base64,${font}";\nexport function Screen() { return <main>Font</main>; }`;
    const originalPath = "packages/font-demo/src/admin.tsx";
    const originalSource = JSON.stringify({ [originalPath]: originalModule });
    const sourceZip = zip([
      [
        "savia-extension.json",
        JSON.stringify({ ...JSON.parse(manifest), id: "custom.font-source" }),
      ],
      ["dist/plugin.js", "export function render() {}"],
      ["src/entry.tsx", entry],
      ["src/preview.json", "{}"],
      ["src/original-source.json", originalSource],
    ]);
    expect(font.length).toBe(1_000_000);
    expect(byteLength(entry)).toBeLessThan(2 * MIB);
    expect(byteLength(originalSource)).toBeLessThan(2 * MIB);
    const parsed = await parsePluginStoreZip(sourceZip);
    const oldCompressedBytes = gzipSync(
      JSON.stringify(parsed.sourceFiles),
    ).toString("base64").length;
    expect(oldCompressedBytes).toBeGreaterThan(1_800_000);

    const tenant = "font-store-source";
    const sourceApp = app(tenant, "admin");
    const upload = async () => {
      const form = new FormData();
      form.set(
        "file",
        new File([sourceZip as BlobPart], "font-source.zip", {
          type: "application/zip",
        }),
      );
      return sourceApp.request(
        "http://localhost/api/plugin-store/upload",
        { method: "POST", body: form },
        platform.env,
      );
    };
    const first = await upload();
    expect(first.status).toBe(200);
    const duplicate = await upload();
    expect(duplicate.status).toBe(200);
    expect(((await duplicate.json()) as any).data.deduped).toBe(true);

    const stored = await platform.env.DB.prepare(
      "SELECT files FROM plugin_store_sources WHERE tenant_id=? AND id=? AND version=?",
    )
      .bind(tenant, "custom.font-source", "1.0.0")
      .first<{ files: string }>();
    expect(stored).toBeTruthy();
    expect(byteLength(stored!.files)).toBeLessThan(1_800_000);

    const recovered = await sourceApp.request(
      "http://localhost/api/plugin-store/custom.font-source/source?version=1.0.0",
      {},
      platform.env,
    );
    expect(recovered.status).toBe(200);
    const recoveredBody = (await recovered.json()) as any;
    expect(recoveredBody.data.synthesized).toBe(false);
    for (const [name, content] of Object.entries(parsed.sourceFiles!)) {
      // Compare booleans so a failure never prints the embedded data.
      expect(recoveredBody.data.files[name] === content, name).toBe(true);
    }
    expect(
      JSON.parse(recoveredBody.data.files["original-source.json"])[
        originalPath
      ] === originalModule,
    ).toBe(true);
  });
});

describe("plugin draft revisions", () => {
  const id = "cb0f3253-ccdd-4aa1-b705-5a87c385b1be";
  const tenant = "draft-history";
  const principal = "history-owner";
  const path = `/api/plugin-projects/${id}`;
  const files = {
    "entry.tsx":
      "export function render() {}\n" + "// stable source\n".repeat(100),
    "savia-extension.json": "{ incomplete",
    "store.json": "{}",
    "preview.json": "{}",
    "original-source.json": JSON.stringify({
      "src/entry.tsx": "export const value = 1;\r\n",
      "src/icon.png": "data:image/png;base64,YWJj",
    }),
  };
  const save = (body: unknown) => request(tenant, principal, path, "PUT", body);
  const get = (suffix = "") => request(tenant, principal, path + suffix);

  it("stores exact source changes, restores as a new revision, and retains chat and settings", async () => {
    const initial = await save({
      files,
      history: [],
      version: 0,
      provider: "companion-runner",
    });
    expect(initial.status).toBe(200);
    const changed = {
      ...files,
      "original-source.json": files["original-source.json"].replace(
        "value = 1",
        "value = 2",
      ),
    };
    const proposalFiles = { ...changed, "preview.json": "{ incomplete" };
    const patch = await createDraftPatch(changed, proposalFiles);
    const history = [{ role: "user", content: "Keep the conversation" }];
    const edit = await save({
      files: changed,
      history,
      version: 1,
      revisionOrigin: "runner",
      editorExtensions: ["savia.formatter"],
      pendingProposal: {
        message: "Review this",
        provider: "companion-runner",
        patch,
      },
    });
    expect(edit.status).toBe(200);
    expect(edit.body.data.pendingProposal.patch).toEqual(patch);
    const metadata = await save({
      files: changed,
      history,
      version: 2,
      editorExtensions: ["savia.formatter"],
      provider: "openrouter",
    });
    expect(metadata.status).toBe(200);
    expect(metadata.body.data.pendingProposal.patch).toEqual(patch);
    const list = await get("/revisions");
    expect(list.body.data.map((r: { version: number }) => r.version)).toEqual([
      2, 1,
    ]);
    expect(list.body.data[0]).toMatchObject({ origin: "runner", kind: "diff" });
    expect(list.body.nextBefore).toBeNull();
    expect(
      (await get("/revisions?before=2")).body.data.map(
        (r: { version: number }) => r.version,
      ),
    ).toEqual([1]);
    expect((await get("/revisions/1")).body.data.files).toEqual(files);
    expect((await get("/revisions/2")).body.data.files).toEqual(changed);
    const restored = await save({
      files,
      history: [],
      version: 3,
      restoreVersion: 1,
      provider: "companion-runner",
      pendingProposal: {
        message: "Do not carry a proposal across a restore",
        provider: "companion-runner",
        patch,
      },
    });
    expect(restored.status).toBe(200);
    expect(restored.body.data.history).toEqual(history);
    expect(restored.body.data.editorExtensions).toEqual(["savia.formatter"]);
    expect(restored.body.data.provider).toBe("openrouter");
    expect(restored.body.data.pendingProposal).toBeUndefined();
    const revision = (await get("/revisions/4")).body.data;
    expect(revision).toMatchObject({
      version: 4,
      origin: "restore",
      restoredFrom: 1,
      files,
    });
    expect((await get("/revisions/2")).body.data.files).toEqual(changed);
  });

  it("recovers and accepts a visual proposal, previews and restores without publishing", async () => {
    const visualPath =
      "/api/plugin-projects/4f23801b-592f-46b2-903e-893e1748b6f4";
    const put = (body: unknown) =>
      request(tenant, principal, visualPath, "PUT", body);
    const read = (suffix = "") =>
      request(tenant, principal, visualPath + suffix);
    const created = await put({ files, history: [], version: 0 });
    expect(created.status).toBe(200);

    const changed = {
      ...files,
      "original-source.json": files["original-source.json"].replace(
        "value = 1",
        "value = 2",
      ),
    };
    const patch = await createDraftPatch(files, changed);
    const pendingProposal = {
      message: "Change the heading",
      provider: "openrouter" as const,
      visual: true as const,
      patch,
    };
    const saved = await put({
      files,
      history: [],
      version: 1,
      pendingProposal,
    });
    expect(saved.status).toBe(200);
    expect(saved.body.data.version).toBe(2);
    const reloaded = await read();
    expect(reloaded.body.data.files).toEqual(files);
    expect(reloaded.body.data.pendingProposal).toEqual(pendingProposal);
    expect(
      (await read("/revisions")).body.data.map(
        (r: { version: number }) => r.version,
      ),
    ).toEqual([1]);

    const accepted = await put({
      patch,
      history: [],
      version: 2,
      revisionOrigin: "visual",
      pendingProposal: null,
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.version).toBe(3);
    expect((await read()).body.data.pendingProposal).toBeUndefined();
    const preview = await read("/revisions/3");
    expect(preview.status).toBe(200);
    expect(preview.body.data).toMatchObject({
      origin: "visual",
      files: changed,
    });
    expect((await read("/revisions/1")).body.data.files).toEqual(files);
    expect((await read()).body.data.version).toBe(3);

    const restored = await put({
      version: 3,
      restoreVersion: 1,
      restoreHash: await fingerprint(files),
    });
    expect(restored.status).toBe(200);
    expect((await read()).body.data.files).toEqual(files);
    expect((await read("/revisions/4")).body.data).toMatchObject({
      origin: "restore",
      restoredFrom: 1,
      files,
    });
    expect(
      (await read("/revisions")).body.data.map(
        (r: { origin: string }) => r.origin,
      ),
    ).toEqual(["restore", "visual", "initial"]);
    const releases = await platform.env.DB.prepare(
      "SELECT count(*) AS count FROM plugin_store_artifacts WHERE tenant_id=?",
    )
      .bind(tenant)
      .first<{ count: number }>();
    expect(releases?.count).toBe(0);
  });

  it("rejects invalid proposals, mismatched restores, stale writes and cross-owner reads", async () => {
    const isolatedPath =
      "/api/plugin-projects/371f3ec3-47c4-487b-b8f4-54ad7f84a852";
    const save = (body: unknown) =>
      request(tenant, principal, isolatedPath, "PUT", body);
    const get = (suffix = "") =>
      request(tenant, principal, isolatedPath + suffix);
    expect((await save({ files, history: [], version: 0 })).status).toBe(200);
    expect(
      (
        await save({
          files: { ...files, "preview.json": "changed" },
          history: [],
          version: 1,
        })
      ).status,
    ).toBe(200);
    const current = (await get()).body.data;
    const invalidPatch = await createDraftPatch(files, {
      ...files,
      "preview.json": "[]",
    });
    expect(
      (
        await save({
          files: current.files,
          history: [],
          version: current.version,
          pendingProposal: {
            message: "Invalid base",
            provider: "openrouter",
            patch: invalidPatch,
          },
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await save({
          files: current.files,
          history: [],
          version: current.version,
          restoreVersion: 1,
        })
      ).status,
    ).toBe(422);
    expect((await save({ files, history: [], version: 1 })).status).toBe(409);
    expect(
      (await request(tenant, "another-owner", isolatedPath + "/revisions"))
        .status,
    ).toBe(404);
    expect(
      (
        await request(
          "another-tenant",
          principal,
          isolatedPath + "/revisions/1",
        )
      ).status,
    ).toBe(404);
    expect((await get("/revisions?before=0")).status).toBe(400);
    expect((await get("/revisions/999")).status).toBe(404);
    expect((await get()).body.data.version).toBe(current.version);
    const deleted = await app(tenant, principal).request(
      `http://localhost${isolatedPath}?version=${current.version}`,
      { method: "DELETE" },
      platform.env,
    );
    expect(deleted.status).toBe(204);
    for (const table of [
      "plugin_project_revisions",
      "plugin_project_proposals",
    ]) {
      const row = await platform.env.DB.prepare(
        `SELECT count(*) AS count FROM ${table} WHERE tenant_id=? AND principal_id=? AND project_id=?`,
      )
        .bind(tenant, principal, isolatedPath.split("/").at(-1))
        .first<{ count: number }>();
      expect(row?.count).toBe(0);
    }
  });

  it("seeds a legacy project before overwriting it", async () => {
    const legacyId = "edbe4ae0-05f4-4b11-b20a-a2e983abe3c2";
    const legacyPath = `/api/plugin-projects/${legacyId}`;
    await platform.env.DB.prepare(
      `INSERT INTO plugin_authoring_projects(tenant_id,principal_id,id,label,files,history,version,updated_at)
       VALUES (?,?,?,?,?,?,?,?)`,
    )
      .bind(
        tenant,
        principal,
        legacyId,
        "Legacy",
        JSON.stringify(files),
        "[]",
        7,
        "2026-01-01T00:00:00Z",
      )
      .run();
    expect(
      (await request(tenant, principal, legacyPath + "/revisions")).body.data[0]
        .version,
    ).toBe(7);
    const changed = { ...files, "preview.json": "{ invalid" };
    const result = await request(tenant, principal, legacyPath, "PUT", {
      files: changed,
      history: [],
      version: 7,
      revisionOrigin: "import",
    });
    expect(result.status).toBe(200);
    expect(
      (
        await request(tenant, principal, legacyPath + "/revisions")
      ).body.data.map((r: { version: number }) => r.version),
    ).toEqual([8, 7]);
    expect(
      (await request(tenant, principal, legacyPath + "/revisions/7")).body.data
        .files,
    ).toEqual(files);
  });

  it("accepts verified patch saves and restores without returning source over patch transport", async () => {
    const patchPath =
      "/api/plugin-projects/b5e34d78-e2fc-40e2-a49f-e88edbb90688";
    const put = (body: unknown) =>
      request(tenant, principal, patchPath, "PUT", body);
    const read = (suffix = "") =>
      request(tenant, principal, patchPath + suffix);
    const created = await put({ files, history: [], version: 0 });
    expect(created.body.data.supportsPatches).toBe(true);
    expect((await read()).body.data.supportsPatches).toBe(true);
    const changed = { ...files, "preview.json": "{ unfinished" };
    const patch = await createDraftPatch(files, changed);
    const saved = await put({
      patch,
      history: [],
      version: 1,
      revisionOrigin: "assistant",
    });
    expect(saved.status).toBe(200);
    expect(Object.keys(saved.body.data).sort()).toEqual([
      "id",
      "updatedAt",
      "version",
    ]);
    expect(saved.body.data.version).toBe(2);
    expect((await read()).body.data.files).toEqual(changed);
    expect((await put({ patch, history: [], version: 1 })).status).toBe(409);
    expect((await put({ patch, history: [], version: 2 })).status).toBe(422);
    const metadata = await createDraftPatch(changed, changed);
    expect(
      (
        await put({
          patch: metadata,
          history: [],
          version: 2,
          provider: "openrouter",
        })
      ).status,
    ).toBe(200);
    expect(
      (await read("/revisions")).body.data.map(
        (r: { version: number }) => r.version,
      ),
    ).toEqual([2, 1]);
    const restored = await put({
      patch: await createDraftPatch(changed, files),
      history: [],
      version: 3,
      restoreVersion: 1,
    });
    expect(restored.status).toBe(200);
    expect((await read("/revisions/4")).body.data).toMatchObject({
      origin: "restore",
      restoredFrom: 1,
      files,
    });
    expect((await read()).body.data.provider).toBe("openrouter");
    const restore = {
      version: 4,
      restoreVersion: 2,
      restoreHash: await fingerprint(changed),
    };
    expect(
      (await put({ ...restore, restoreHash: await fingerprint(files) })).status,
    ).toBe(409);
    expect((await put({ ...restore, files })).status).toBe(422);
    expect((await put({ ...restore, restoreVersion: 3 })).status).toBe(404);
    expect((await read()).body.data.version).toBe(4);
    const receipt = await put(restore);
    expect(receipt.status).toBe(200);
    expect(receipt.body.data.version).toBe(5);
    expect(receipt.body.data.files).toBeUndefined();
    expect((await read("/revisions/5")).body.data).toMatchObject({
      origin: "restore",
      restoredFrom: 2,
      files: changed,
    });
    expect((await put(restore)).status).toBe(409);
  });

  it("allows only one concurrent patch at the same project version", async () => {
    const concurrentPath =
      "/api/plugin-projects/2025d8ec-11c1-40f8-a698-19f330c72c75";
    const put = (body: unknown) =>
      request(tenant, principal, concurrentPath, "PUT", body);
    expect((await put({ files, history: [], version: 0 })).status).toBe(200);
    const patches = await Promise.all(
      ["first", "second"].map((text) =>
        createDraftPatch(files, { ...files, "preview.json": text }),
      ),
    );
    const results = await Promise.all(
      patches.map((patch) => put({ patch, history: [], version: 1 })),
    );
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    const revisions = await request(
      tenant,
      principal,
      concurrentPath + "/revisions",
    );
    expect(
      revisions.body.data.map((r: { version: number }) => r.version),
    ).toEqual([2, 1]);
  });

  it("keeps the saved project and revisions accessible if its pending proposal is damaged", async () => {
    const project = "6e502cc4-30e0-4579-bb21-75e66968bd58";
    const url = "/api/plugin-projects/" + project;
    const proposal = {
      provider: "companion-runner",
      message: "Proposed source",
      patch: await createDraftPatch(files, { ...files, "preview.json": "[]" }),
    };
    expect(
      (
        await request(tenant, principal, url, "PUT", {
          files,
          history: [],
          version: 0,
          pendingProposal: proposal,
        })
      ).status,
    ).toBe(200);
    await platform.env.DB.prepare(
      "UPDATE plugin_project_proposals SET payload=? WHERE tenant_id=? AND principal_id=? AND project_id=?",
    )
      .bind("{}", tenant, principal, project)
      .run();
    const saved = await request(tenant, principal, url);
    expect(saved.body.data).toMatchObject({
      files,
      version: 1,
      proposalUnavailable: true,
    });
    expect(saved.body.data.pendingProposal).toBeUndefined();
    expect(
      (await request(tenant, principal, url + "/revisions/1")).body.data.files,
    ).toEqual(files);
  });

  it("pages through long histories and isolates a damaged chain at the next checkpoint", async () => {
    const project = "1c070b0c-703f-4bd0-9bd5-6e75b458da66";
    const url = "/api/plugin-projects/" + project;
    const put = (body: unknown) => request(tenant, principal, url, "PUT", body);
    const get = (suffix = "") => request(tenant, principal, url + suffix);
    const source = (version: number) => ({
      ...files,
      "preview.json": JSON.stringify({ currentVersion: version }),
      "entry.tsx": files["entry.tsx"].repeat(8),
    });
    expect(
      (await put({ files: source(1), history: [], version: 0 })).status,
    ).toBe(200);
    const total = 35;
    for (let version = 1; version < total; version++) {
      const patch = await createDraftPatch(
        source(version),
        source(version + 1),
      );
      const result = await put({ patch, history: [], version });
      expect(result.status).toBe(200);
      expect(result.body.data.version).toBe(version + 1);
    }
    const first = (await get("/revisions")).body;
    const last = (await get("/revisions?before=" + first.nextBefore)).body;
    expect(first.data).toHaveLength(30);
    expect(last.data).toHaveLength(5);
    expect(last.nextBefore).toBeNull();
    const all = [...first.data, ...last.data];
    expect(all.map((row) => row.version)).toEqual(
      Array.from({ length: total }, (_, index) => total - index),
    );
    expect(all.every((row) => !("files" in row) && !("payload" in row))).toBe(
      true,
    );
    expect(
      all.filter((row) => row.kind === "base").map((row) => row.version),
    ).toEqual([22, 1]);
    expect(all.at(-1).bytes).toBeLessThan(
      byteLength(JSON.stringify(source(1))) / 2,
    );
    for (const version of [1, 2, 21, 22, 23, total])
      expect((await get("/revisions/" + version)).body.data.files).toEqual(
        source(version),
      );
    await platform.env.DB.prepare(
      "UPDATE plugin_project_revisions SET payload=? WHERE tenant_id=? AND principal_id=? AND project_id=? AND version=10",
    )
      .bind("{}", tenant, principal, project)
      .run();
    expect((await get("/revisions/21")).status).toBe(409);
    expect(
      (
        await put({
          files: source(21),
          history: [],
          version: total,
          restoreVersion: 21,
        })
      ).status,
    ).toBe(409);
    expect((await get()).body.data.files).toEqual(source(total));
    expect((await get("/revisions/23")).body.data.files).toEqual(source(23));
    expect(
      (
        await put({
          files: source(2),
          history: [],
          version: total,
          restoreVersion: 2,
        })
      ).status,
    ).toBe(200);
    expect((await get("/revisions/36")).body.data.files).toEqual(source(2));
    expect((await get("/revisions/35")).body.data.files).toEqual(source(35));
  }, 30_000);

  it("checkpoints after a bounded chain and when a patch is larger than its base", async () => {
    let current = files;
    let row = await makeRevision(current, 1, "now", "initial", null);
    for (let version = 2; version <= MAX_DIFF_DEPTH + 2; version++) {
      const next = { ...current, "preview.json": JSON.stringify({ version }) };
      const nextRow = await makeRevision(next, version, "now", "edit", null, {
        row,
        files: current,
      });
      expect(nextRow.depth).toBe(
        version <= MAX_DIFF_DEPTH + 1 ? version - 1 : 0,
      );
      current = next;
      row = nextRow;
    }
    const tiny = {
      "entry.tsx": "",
      "savia-extension.json": "",
      "store.json": "",
      "preview.json": "",
    };
    const tinyRow = await makeRevision(tiny, 1, "now", "initial", null);
    const next = await makeRevision(
      { ...tiny, "preview.json": "x" },
      2,
      "now",
      "edit",
      null,
      { row: tinyRow, files: tiny },
    );
    expect(next.kind).toBe("base");
    const largeChain = await makeRevision(
      { ...files, "preview.json": "changed" },
      3,
      "now",
      "edit",
      null,
      { row: { version: 2, depth: 1, diffBytes: 1_799_999 }, files },
    );
    expect(largeChain.kind).toBe("base");
  });
});
