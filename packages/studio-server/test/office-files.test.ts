import { migrationStatements } from "./migration-statements";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { getPlatformProxy } from "wrangler";
import { readFileSync, readdirSync } from "node:fs";
import { createStudioApp } from "../src/index";
import { OFFICE_FORMATS } from "@savia/studio-shared/office";
import type { AccessGrant } from "@savia/studio-shared/access-control";
import type { Env } from "../src/context";
import { cleanDeletedAttachmentObjects } from "../src/attachment-deletions";
let platform: Awaited<ReturnType<typeof getPlatformProxy<Env["Bindings"]>>>;
const app = createStudioApp("agency:1", { principalId: "editor-1" });
const other = createStudioApp("agency:2", { principalId: "editor-2" });
const bytes = readFileSync(new URL("./fixtures/office.docx", import.meta.url));
let sequence = 0;
beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  for (const name of readdirSync("migrations")
    .filter((n) => n.endsWith(".sql"))
    .sort())
    for (const sql of migrationStatements(
      readFileSync("migrations/" + name, "utf8"),
    ))
      await platform.env.DB.prepare(sql).run();
  await platform.env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS office_settings(tenant_id TEXT PRIMARY KEY NOT NULL,platform_allowed INTEGER NOT NULL DEFAULT 1,tenant_enabled INTEGER NOT NULL DEFAULT 1,updated_by TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  ).run();
  await platform.env.DB.prepare(
    `INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES ('agency:1','contracts','Contracts','','{"fields":{"document":{"type":"R2Attachment","label":"Document"}}}')`,
  ).run();
  await platform.env.DB.prepare(
    "INSERT INTO studio_records(id,tenant_id,object_name,data) VALUES ('record-1','agency:1','contracts','{}')",
  ).run();
});
afterAll(async () => {
  await platform?.dispose();
});
async function seed() {
  const id = "office-" + ++sequence,
    key = "agency:1/record-1/" + id;
  await platform.env.FILES.put(key, bytes);
  await platform.env.DB.prepare(
    "INSERT INTO studio_files(id,tenant_id,object_name,record_id,name,mime,size,storage_key) VALUES (?,'agency:1','contracts','record-1','policy.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document',?,?)",
  )
    .bind(id, bytes.length, key)
    .run();
  return { id, key };
}
const req = (path: string, init?: RequestInit) =>
  app.request("http://localhost/api" + path, init, platform.env);
function revisionForm(version: number, content: Uint8Array = bytes) {
  const form = new FormData();
  form.set("version", String(version));
  form.set(
    "file",
    new File([content], "policy.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    }),
  );
  return form;
}
async function save(id: string, version: number, content: Uint8Array = bytes) {
  return req("/file/" + id + "/revisions", {
    method: "POST",
    body: revisionForm(version, content),
  });
}
describe("Office revisions on real D1 and R2", () => {
  it("returns editable metadata only within the owning tenant", async () => {
    const { id } = await seed();
    const response = await req("/file/" + id + "/office");
    expect(response.status).toBe(200);
    expect(((await response.json()) as any).data).toMatchObject({
      id,
      version: 1,
      name: "policy.docx",
      recordId: "record-1",
    });
    expect(
      (
        await other.request(
          "http://localhost/api/file/" + id + "/office",
          {},
          platform.env,
        )
      ).status,
    ).toBe(404);
  });
  it("uses collection record and field grants to open and save Office attachments", async () => {
    const scope = "tenant:101";
    const id = "scoped-office";
    const key = `${scope}/record/${id}`;
    const db = platform.env.DB;
    await db.exec(
      "CREATE TABLE IF NOT EXISTS access_revisions(scope TEXT PRIMARY KEY,revision INTEGER)",
    );
    await db.batch([
      db
        .prepare("INSERT INTO access_revisions(scope,revision) VALUES (?,1)")
        .bind(scope),
      db
        .prepare(
          `INSERT INTO studio_objects(tenant_id,name,label,config) VALUES (?,'contracts','Contracts','{"fields":{"document":{"type":"R2Attachment","label":"Document"}}}')`,
        )
        .bind(scope),
      db
        .prepare(
          `INSERT INTO studio_records(id,tenant_id,object_name,data) VALUES ('record',?,'contracts','{"region":"north"}')`,
        )
        .bind(scope),
      db
        .prepare(
          `INSERT INTO studio_files(id,tenant_id,object_name,record_id,field_name,name,mime,size,storage_key)
         VALUES (?,?,'contracts','record','document','policy.docx',?,?,?)`,
        )
        .bind(id, scope, OFFICE_FORMATS.docx.mime, bytes.length, key),
    ]);
    await platform.env.FILES.put(key, bytes);
    const read: AccessGrant = {
      id: "view-document",
      roleId: "documents",
      resource: "collection:contracts",
      action: "read",
      fields: ["document"],
      predicate: { all: true },
    };
    const update: AccessGrant = {
      ...read,
      id: "edit-document",
      action: "update",
    };
    function as(principalId: string, grants: AccessGrant[]) {
      const app = createStudioApp(scope, {
        principalId,
        accessPolicy: { scope, principalId, revision: 1, grants },
      });
      return (path: string, init: RequestInit = {}) =>
        app.request(`/api/file/${id}${path}`, init, platform.env);
    }
    const viewer = as("viewer", [read, { ...update, fields: ["name"] }]);
    const editor = as("editor", [read, update]);
    const open = await viewer("/office");
    expect(open.status, await open.clone().text()).toBe(200);
    expect(await open.json()).toMatchObject({ data: { readOnly: true } });
    expect((await viewer("/revisions")).status).toBe(200);
    expect((await viewer("/revisions/1/download")).status).toBe(200);
    expect(
      (await viewer("/revisions", { method: "POST", body: revisionForm(1) }))
        .status,
    ).toBe(403);

    for (const denied of [
      as("hidden-field", [{ ...read, fields: ["name"] }, update]),
      as("hidden-row", [
        {
          ...read,
          predicate: { field: "region", op: "eq", value: { literal: "south" } },
        },
        update,
      ]),
    ]) {
      for (const path of ["/office", "/revisions", "/revisions/1/download"]) {
        expect((await denied(path)).status).toBe(403);
      }
      expect(
        (await denied("/revisions", { method: "POST", body: revisionForm(1) }))
          .status,
      ).toBe(403);
    }

    expect(await (await editor("/office")).json()).toMatchObject({
      data: { readOnly: false },
    });
    const saved = await editor("/revisions", {
      method: "POST",
      body: revisionForm(1),
    });
    expect(saved.status, await saved.clone().text()).toBe(201);
    expect(await (await viewer("/revisions")).json()).toMatchObject({
      data: [{ version: 2, created_by: "editor" }, { version: 1 }],
    });
    await db
      .prepare("UPDATE access_revisions SET revision=2 WHERE scope=?")
      .bind(scope)
      .run();
    expect(
      (await editor("/revisions", { method: "POST", body: revisionForm(2) }))
        .status,
    ).toBe(409);
    const revisions = await platform.env.FILES.list({
      prefix: `${key}/revisions/`,
    });
    expect(revisions.objects).toHaveLength(1);
    const version = await db
      .prepare("SELECT version FROM studio_files WHERE tenant_id=? AND id=?")
      .bind(scope, id)
      .first<number>("version");
    expect(version).toBe(2);
  });
  it("retains original and edited bytes with author and downloadable history", async () => {
    const { id, key } = await seed();
    const response = await save(id, 1);
    expect(response.status, await response.clone().text()).toBe(201);
    expect(((await response.json()) as any).data.version).toBe(2);
    const revisions = await req("/file/" + id + "/revisions");
    const data = ((await revisions.json()) as any).data;
    expect(data.map((r: any) => r.version)).toEqual([2, 1]);
    expect(data[0].created_by).toBe("editor-1");
    for (const version of [1, 2]) {
      const download = await req(
        "/file/" + id + "/revisions/" + version + "/download",
      );
      expect(download.status).toBe(200);
      expect(new Uint8Array(await download.arrayBuffer())).toEqual(
        new Uint8Array(bytes),
      );
    }
    expect(await platform.env.FILES.head(key)).not.toBeNull();
  });
  it("confirms the original association after the attachment has been edited", async () => {
    const form = new FormData();
    form.set("field", "document");
    form.set(
      "file",
      new File([bytes], "policy.docx", { type: OFFICE_FORMATS.docx.mime }),
    );
    const upload = await req("/file-drafts/contracts", {
      method: "POST",
      body: form,
    });
    expect(upload.status, await upload.clone().text()).toBe(201);
    const { data: draft } = (await upload.json()) as {
      data: { id: string; version: number };
    };
    const path = `/file-drafts/${draft.id}/attach`;
    const attempt = (
      recordId = "record-1",
      version = draft.version,
    ): RequestInit => ({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recordId, version }),
    });
    expect((await req(path, attempt())).status).toBe(200);
    const edited = await save(draft.id, draft.version + 1);
    expect(edited.status, await edited.clone().text()).toBe(201);

    const retry = await req(path, attempt());
    expect(retry.status, await retry.clone().text()).toBe(200);
    expect(await retry.json()).toMatchObject({
      data: {
        id: draft.id,
        recordId: "record-1",
        field: "document",
        version: draft.version + 2,
      },
    });
    const anotherEditor = createStudioApp("agency:1", {
      principalId: "editor-2",
    });
    expect(
      (
        await anotherEditor.request(
          "http://localhost/api" + path,
          attempt(),
          platform.env,
        )
      ).status,
    ).toBe(403);
    for (const invalid of [
      attempt("other-record"),
      attempt("record-1", draft.version + 1),
    ]) {
      const response = await req(path, invalid);
      expect(response.status).toBe(404);
      expect(await response.json()).not.toHaveProperty("code");
    }
    const count = await platform.env.DB.prepare(
      "SELECT count(*) AS total FROM studio_audit WHERE action='file.attached' AND json_extract(detail,'$.temporaryId')=?",
    )
      .bind(draft.id)
      .first<number>("total");
    expect(count).toBe(1);
  });
  it("rejects stale saves and allows only one concurrent writer", async () => {
    const { id } = await seed();
    const responses = await Promise.all([save(id, 1), save(id, 1)]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await save(id, 1)).status).toBe(409);
    expect(
      (
        await platform.env.DB.prepare(
          "SELECT count(*) AS n FROM studio_file_revisions WHERE file_id=?",
        )
          .bind(id)
          .first<any>()
      ).n,
    ).toBe(2);
  });
  it("rejects corrupt office files without adding revisions", async () => {
    const { id } = await seed();
    expect(
      (await save(id, 1, new TextEncoder().encode("not a ZIP"))).status,
    ).toBe(422);
    expect(
      (
        await platform.env.DB.prepare(
          "SELECT version FROM studio_files WHERE id=?",
        )
          .bind(id)
          .first<any>()
      ).version,
    ).toBe(1);
  });
  it("blocks office editor routes while the tenant office suite is disabled", async () => {
    const { id } = await seed();
    await platform.env.DB.prepare(
      "INSERT INTO office_settings(tenant_id,platform_allowed,tenant_enabled) VALUES('agency:1',1,0)",
    ).run();
    for (const path of [
      "/file/" + id + "/office",
      "/file/" + id + "/revisions",
      "/file/" + id + "/revisions/1/download",
    ]) {
      const response = await req(path);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        error: { code: "OFFICE_SUITE_DISABLED" },
      });
    }
    const response = await save(id, 1);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "OFFICE_SUITE_DISABLED" },
    });
    await platform.env.DB.prepare(
      "DELETE FROM office_settings WHERE tenant_id='agency:1'",
    ).run();
  });
  it("rejects saves after the parent record is deleted", async () => {
    const { id } = await seed();
    await platform.env.DB.prepare(
      "UPDATE studio_records SET deleted_at='2026-09-19' WHERE id='record-1'",
    ).run();
    expect((await save(id, 1)).status).toBe(404);
    await platform.env.DB.prepare(
      "UPDATE studio_records SET deleted_at=NULL WHERE id='record-1'",
    ).run();
  });
  it("keeps revision downloads private and removes access after deleting the file", async () => {
    const { id } = await seed();
    expect((await save(id, 1)).status).toBe(201);
    expect(
      (
        await other.request(
          "http://localhost/api/file/" + id + "/revisions/1/download",
          {},
          platform.env,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await req("/file/" + id, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: 2 }),
        })
      ).status,
    ).toBe(200);
    expect((await req("/file/" + id + "/revisions/1/download")).status).toBe(
      404,
    );
  });
  it("does not remove bytes when a save wins the race with deletion", async () => {
    const { id, key } = await seed();
    const db = platform.env.DB;
    const racingDb = new Proxy(db, {
      get(target, property) {
        if (property === "batch")
          return async (statements: D1PreparedStatement[]) => {
            expect((await save(id, 1)).status).toBe(201);
            return target.batch(statements);
          };
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const response = await app.request(
      "http://localhost/api/file/" + id,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: 1 }),
      },
      { ...platform.env, DB: racingDb },
    );
    expect(response.status).toBe(409);
    expect(await platform.env.FILES.head(key)).not.toBeNull();
    expect((await req("/file/" + id + "/revisions/2/download")).status).toBe(
      200,
    );
  });
  it("preserves the original when object storage rejects the new revision", async () => {
    const { id, key } = await seed();
    const bucket = new Proxy(platform.env.FILES, {
      get(target, property) {
        if (property === "put")
          return async () => {
            throw new Error("Synthetic storage failure");
          };
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const form = new FormData();
    form.set("version", "1");
    form.set(
      "file",
      new File([bytes], "policy.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    );
    const response = await app.request(
      "http://localhost/api/file/" + id + "/revisions",
      { method: "POST", body: form },
      { ...platform.env, FILES: bucket },
    );
    expect(response.status).toBe(500);
    expect(await platform.env.FILES.head(key)).not.toBeNull();
    expect(
      ((await (await req("/file/" + id + "/office")).json()) as any).data
        .version,
    ).toBe(1);
  });
  it("queues a rejected revision for cleanup when object storage cannot delete it", async () => {
    const { id, key } = await seed();
    const { DB: db, FILES: files } = platform.env;
    let rejectedKey = "";
    const bucket = new Proxy(files, {
      get(target, property) {
        if (property === "put")
          return async (
            path: string,
            content: ArrayBuffer,
            options: R2PutOptions,
          ) => {
            await target.put(path, content, options);
            rejectedKey = path;
            await db
              .prepare("UPDATE studio_files SET version=2 WHERE id=?")
              .bind(id)
              .run();
          };
        if (property === "delete")
          return async () => {
            throw new Error("R2 temporarily unavailable");
          };
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const response = await app.request(
      `http://localhost/api/file/${id}/revisions`,
      { method: "POST", body: revisionForm(1) },
      { ...platform.env, FILES: bucket },
    );
    expect(response.status).toBe(409);
    expect(await files.head(rejectedKey)).not.toBeNull();
    expect(
      await db
        .prepare(
          "SELECT storage_key FROM studio_file_deletions WHERE tenant_id=? AND file_id=?",
        )
        .bind("agency:1", id)
        .first(),
    ).toEqual({ storage_key: rejectedKey });

    await db
      .prepare(
        "UPDATE studio_file_deletions SET next_attempt_at=0 WHERE storage_key=?",
      )
      .bind(rejectedKey)
      .run();
    await cleanDeletedAttachmentObjects(db, files, {
      tenant: "agency:1",
      fileId: id,
    });
    expect(await files.head(rejectedKey)).toBeNull();
    expect(await files.head(key)).not.toBeNull();
  });
  it("rejects oversized revisions without changing the file", async () => {
    const { id } = await seed();
    expect(
      (await save(id, 1, new Uint8Array(5 * 1024 * 1024 + 1))).status,
    ).toBe(413);
    expect(
      ((await (await req("/file/" + id + "/office")).json()) as any).data
        .version,
    ).toBe(1);
  });

  it("respects a read-only attachment field", async () => {
    const { id } = await seed();
    await platform.env.DB.prepare(
      "UPDATE studio_objects SET config=? WHERE tenant_id='agency:1' AND name='contracts'",
    )
      .bind(
        JSON.stringify({
          fields: {
            document: {
              type: "R2Attachment",
              label: "Document",
              readOnly: true,
            },
          },
        }),
      )
      .run();
    await platform.env.DB.prepare(
      "UPDATE studio_files SET field_name='document' WHERE id=?",
    )
      .bind(id)
      .run();
    try {
      expect(
        ((await (await req("/file/" + id + "/office")).json()) as any).data
          .readOnly,
      ).toBe(true);
      expect((await save(id, 1)).status).toBe(403);
    } finally {
      await platform.env.DB.prepare(
        "UPDATE studio_objects SET config='{\"fields\":{}}' WHERE tenant_id='agency:1' AND name='contracts'",
      ).run();
    }
  });
});

it.each(["docx", "xlsx", "pptx"] as const)(
  "persists a new blank %s attachment and its next Office revision",
  async (format) => {
    const content = readFileSync(
      new URL(
        `../../../apps/admin/public/office/templates/blank.${format}`,
        import.meta.url,
      ),
    );
    const filename = `New file.${format}`;
    const mime = OFFICE_FORMATS[format].mime;
    const form = new FormData();
    form.set("file", new File([content], filename, { type: mime }));
    const uploaded = await req("/files/contracts/record-1", {
      method: "POST",
      body: form,
    });
    expect(uploaded.status).toBe(201);
    const attachment = ((await uploaded.json()) as any).data;
    const metadata = await req("/file/" + attachment.id + "/office");
    expect(metadata.status).toBe(200);
    expect(((await metadata.json()) as any).data).toMatchObject({
      name: filename,
      version: 1,
      readOnly: false,
    });
    const revision = new FormData();
    revision.set("version", "1");
    revision.set("file", new File([content], filename, { type: mime }));
    const saved = await req("/file/" + attachment.id + "/revisions", {
      method: "POST",
      body: revision,
    });
    expect(saved.status, await saved.clone().text()).toBe(201);
    expect(((await saved.json()) as any).data.version).toBe(2);
    const listed = (
      (await (await req("/files/contracts/record-1")).json()) as any
    ).data;
    expect(listed.find((file: any) => file.id === attachment.id)).toMatchObject(
      { name: filename, version: 2 },
    );
  },
);
