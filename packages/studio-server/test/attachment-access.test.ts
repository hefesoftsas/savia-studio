import { readFileSync, readdirSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AccessGrant } from "@savia/studio-shared/access-control";
import { makeConfig } from "@savia/studio-shared/metadata";
import { createStudioApp } from "../src/index";
import type { Env } from "../src/context";
import { migrationStatements } from "./migration-statements";

const tenant = "tenant:101";
const object = "attachment_access";
let platform: Awaited<ReturnType<typeof getPlatformProxy<Env["Bindings"]>>>;

function scopedApp(principalId: string, action: "create" | "update") {
  const grant: AccessGrant = {
    id: "write-grant",
    roleId: "attachment-editor",
    resource: `collection:${object}`,
    action,
    predicate: { field: "region", op: "eq", value: { literal: "north" } },
    fields: ["name", "region", "contract"],
  };
  const app = createStudioApp(tenant, {
    principalId,
    accessPolicy: { principalId, scope: tenant, revision: 1, grants: [grant] },
  });
  const request = (path: string, init: RequestInit = {}) =>
    app.request(`/api${path}`, init, platform.env);
  const json = (path: string, method: string, body: unknown, key?: string) =>
    request(path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      body: JSON.stringify(body),
    });
  const upload = (target: Record<string, string>, field = "contract") => {
    const form = new FormData();
    form.set("field", field);
    form.set(
      "file",
      new File(["test contents"], "contract.pdf", { type: "application/pdf" }),
    );
    for (const [name, value] of Object.entries(target)) form.set(name, value);
    return request(`/file-drafts/${object}`, { method: "POST", body: form });
  };
  return { request, json, upload };
}

function scopedReadWriteApp(principalId: string, db = platform.env.DB) {
  const grants: AccessGrant[] = ["read", "create", "update"].map((action) => ({
    id: `${action}-grant`,
    roleId: "attachment-editor",
    resource: `collection:${object}`,
    action: action as AccessGrant["action"],
    predicate: { field: "region", op: "eq", value: { literal: "north" } },
    fields: ["name", "region", "contract"],
  }));
  const app = createStudioApp(tenant, {
    principalId,
    accessPolicy: { principalId, scope: tenant, revision: 1, grants },
  });
  return (path: string) =>
    app.request(`/api${path}`, {}, { ...platform.env, DB: db });
}

async function result(response: Response, status: number) {
  const body = await response.text();
  expect(response.status, body).toBe(status);
  return JSON.parse(body) as { data: { id: string; version: number } };
}

beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  const db = platform.env.DB;
  for (const file of readdirSync("migrations")
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    for (const sql of migrationStatements(
      readFileSync(`migrations/${file}`, "utf8"),
    )) {
      await db.prepare(sql).run();
    }
  }
  await db.exec(
    "CREATE TABLE access_revisions(scope TEXT PRIMARY KEY,revision INTEGER); INSERT INTO access_revisions VALUES ('tenant:101',1)",
  );
  const config = makeConfig({
    name: { type: "Textbox", label: "Name" },
    region: { type: "Textbox", label: "Region" },
    contract: { type: "R2Attachment", label: "Contract" },
    restricted: { type: "R2Attachment", label: "Restricted" },
  });
  await db
    .prepare(
      "INSERT INTO studio_objects(tenant_id,name,label,config) VALUES(?,?,?,?)",
    )
    .bind(tenant, object, "Attachments", JSON.stringify(config))
    .run();
  await db
    .prepare(
      "INSERT INTO studio_records(tenant_id,id,object_name,data,created_by) VALUES(?,'older',?,'{\"region\":\"north\"}','alice'),(?,'south',?,'{\"region\":\"south\"}','alice')",
    )
    .bind(tenant, object, tenant, object)
    .run();
});

afterAll(async () => platform?.dispose());

it("allows a creator to attach their own draft only to the record created by the matching request", async () => {
  const alice = scopedApp("alice", "create");
  const bob = scopedApp("bob", "create");
  const createRequestKey = "create-attachment-record";
  expect((await alice.upload({ createRequestKey }, "restricted")).status).toBe(
    403,
  );
  const { data: draft } = await result(
    await alice.upload({ createRequestKey }),
    201,
  );
  const path = `/file-drafts/${draft.id}/attach`;
  const download = `/file/${draft.id}/download`;
  expect(await (await alice.request(download)).text()).toBe("test contents");
  expect((await bob.request(download)).status).toBe(403);
  expect(
    (
      await bob.json(`/file/${draft.id}`, "DELETE", {
        version: draft.version,
        draftOnly: true,
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await alice.json(path, "POST", {
        recordId: "older",
        version: draft.version,
      })
    ).status,
  ).toBe(403);

  const { data: created } = await result(
    await alice.json(
      `/records/${object}`,
      "POST",
      { name: "New", region: "north" },
      createRequestKey,
    ),
    201,
  );
  expect((await alice.upload({ createRequestKey })).status).toBe(409);
  const body = { recordId: created.id, version: draft.version };
  expect((await bob.json(path, "POST", body)).status).toBe(403);
  const saved = await result(await alice.json(path, "POST", body), 200);
  expect(saved.data.id).toBe(draft.id);
  expect(await result(await alice.json(path, "POST", body), 200)).toEqual(
    saved,
  );
  expect((await alice.request(download)).status).toBe(403);
});

it("lists only the creator's live drafts associated with a readable record", async () => {
  const alice = scopedReadWriteApp("alice");
  const bob = scopedReadWriteApp("bob");
  const targeted = await (async () => {
    const form = new FormData();
    form.set("field", "contract");
    form.set("recordId", "older");
    form.set(
      "file",
      new File(["target"], "target.pdf", { type: "application/pdf" }),
    );
    const response = await createStudioApp(tenant, {
      principalId: "alice",
      accessPolicy: {
        principalId: "alice",
        scope: tenant,
        revision: 1,
        grants: [
          ...(["read", "create", "update"] as const).map((action) => ({
            id: `${action}-grant`,
            roleId: "attachment-editor",
            resource: `collection:${object}`,
            action,
            predicate: {
              field: "region",
              op: "eq",
              value: { literal: "north" },
            },
            fields: ["name", "region", "contract"],
          })),
        ],
      },
    }).request(
      `/api/file-drafts/${object}`,
      { method: "POST", body: form },
      platform.env,
    );
    expect(response.status).toBe(201);
    return ((await response.json()) as { data: { id: string } }).data;
  })();
  const createRequestKey = "resumable-create-record";
  const receiptRecord = {
    id: "resumable-record",
    _version: 1,
    created_by: "alice",
    created_at: "2026-04-10T10:00:00.000Z",
  };
  const form = new FormData();
  form.set("field", "contract");
  form.set("createRequestKey", createRequestKey);
  form.set(
    "file",
    new File(["intent"], "intent.pdf", { type: "application/pdf" }),
  );
  const upload = await createStudioApp(tenant, {
    principalId: "alice",
    accessPolicy: {
      principalId: "alice",
      scope: tenant,
      revision: 1,
      grants: ["read", "create", "update"].map((action) => ({
        id: `${action}-grant`,
        roleId: "attachment-editor",
        resource: `collection:${object}`,
        action: action as AccessGrant["action"],
        predicate: { field: "region", op: "eq", value: { literal: "north" } },
        fields: ["name", "region", "contract"],
      })),
    },
  }).request(
    `/api/file-drafts/${object}`,
    { method: "POST", body: form },
    platform.env,
  );
  expect(upload.status).toBe(201);
  await platform.env.DB.prepare(
    "INSERT INTO studio_records(tenant_id,id,object_name,data,created_by,created_at) VALUES(?,?,?,?,?,?)",
  )
    .bind(
      tenant,
      receiptRecord.id,
      object,
      JSON.stringify({ region: "north" }),
      "alice",
      receiptRecord.created_at,
    )
    .run();
  await platform.env.DB.prepare(
    "INSERT INTO studio_requests(tenant_id,request_key,fingerprint,response) VALUES(?,?,?,?)",
  )
    .bind(
      tenant,
      createRequestKey,
      "fingerprint",
      JSON.stringify({ result: { data: receiptRecord } }),
    )
    .run();
  const missingReceiptDrafts = Array.from({ length: 105 }, () => {
    const id = crypto.randomUUID();
    return platform.env.DB.prepare(
      "INSERT INTO studio_file_drafts(id,tenant_id,object_name,field_name,name,mime,size,storage_key,expires_at,created_by,create_request_key) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    ).bind(
      id,
      tenant,
      object,
      "contract",
      "pending.pdf",
      "application/pdf",
      7,
      `${tenant}/temporary/${id}`,
      new Date(Date.now() + 60_000).toISOString(),
      "alice",
      `missing-receipt-${id}`,
    );
  });
  await platform.env.DB.batch(missingReceiptDrafts);

  const targetedResponse = await alice(`/file-drafts/${object}?recordId=older`);
  expect(targetedResponse.status).toBe(200);
  const targetedBody = (await targetedResponse.json()) as {
    data: Array<Record<string, unknown>>;
  };
  expect(targetedBody.data).toHaveLength(1);
  expect(targetedBody.data[0]).toMatchObject({
    id: targeted.id,
    field: "contract",
    recordId: "older",
  });
  expect(targetedBody.data[0]).not.toHaveProperty("storage_key");

  const intentResponse = await alice(`/file-drafts/${object}`);
  expect(intentResponse.status).toBe(200);
  const intentBody = (await intentResponse.json()) as {
    data: Array<Record<string, unknown>>;
  };
  expect(intentBody.data).toHaveLength(1);
  expect(intentBody.data[0]).toMatchObject({
    field: "contract",
    recordId: receiptRecord.id,
  });
  expect(Object.keys(intentBody.data[0]).sort()).toEqual(
    [
      "expiresAt",
      "field",
      "id",
      "mime",
      "name",
      "recordId",
      "size",
      "version",
    ].sort(),
  );
  expect((await bob(`/file-drafts/${object}`)).status).toBe(200);
  expect(
    (
      (await (await bob(`/file-drafts/${object}`)).json()) as {
        data: unknown[];
      }
    ).data,
  ).toEqual([]);

  const pendingForm = new FormData();
  pendingForm.set("field", "contract");
  pendingForm.set("createRequestKey", "uncommitted-create-record");
  pendingForm.set(
    "file",
    new File(["pending"], "pending.pdf", { type: "application/pdf" }),
  );
  const pendingUpload = await createStudioApp(tenant, {
    principalId: "alice",
    accessPolicy: {
      principalId: "alice",
      scope: tenant,
      revision: 1,
      grants: ["read", "create", "update"].map((action) => ({
        id: `${action}-grant`,
        roleId: "attachment-editor",
        resource: `collection:${object}`,
        action: action as AccessGrant["action"],
        predicate: { field: "region", op: "eq", value: { literal: "north" } },
        fields: ["name", "region", "contract"],
      })),
    },
  }).request(
    `/api/file-drafts/${object}`,
    { method: "POST", body: pendingForm },
    platform.env,
  );
  expect(pendingUpload.status).toBe(201);
  const afterPendingUpload = await alice(`/file-drafts/${object}`);
  expect(
    ((await afterPendingUpload.json()) as { data: unknown[] }).data,
  ).toHaveLength(1);

  const keysetRecord = {
    id: "keyset-target-record",
    _version: 1,
    created_by: "alice",
    created_at: "2026-04-12T10:00:00.000Z",
  };
  const keysetKey = "keyset-target-create";
  await platform.env.DB.prepare(
    "INSERT INTO studio_records(tenant_id,id,object_name,data,created_by,created_at) VALUES(?,?,?,?,?,?)",
  )
    .bind(
      tenant,
      keysetRecord.id,
      object,
      JSON.stringify({ region: "north" }),
      "alice",
      keysetRecord.created_at,
    )
    .run();
  await platform.env.DB.prepare(
    "INSERT INTO studio_requests(tenant_id,request_key,fingerprint,response) VALUES(?,?,?,?)",
  )
    .bind(
      tenant,
      keysetKey,
      "fingerprint",
      JSON.stringify({ result: { data: keysetRecord } }),
    )
    .run();
  await platform.env.DB.prepare(
    "INSERT INTO studio_file_drafts(id,tenant_id,object_name,field_name,name,mime,size,storage_key,expires_at,created_by,create_request_key) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
  )
    .bind(
      "zzzz-keyset-target-draft",
      tenant,
      object,
      "contract",
      "target.pdf",
      "application/pdf",
      6,
      `${tenant}/temporary/zzzz-keyset-target-draft`,
      new Date(Date.now() + 60 * 60_000).toISOString(),
      "alice",
      keysetKey,
    )
    .run();
  const unrelatedReceiptStatements = Array.from({ length: 105 }, (_, index) => {
    const sequence = String(index).padStart(12, "0");
    const id = `00000000-0000-4000-8000-${sequence}`;
    const requestKey = `keyset-unrelated-${sequence}`;
    const receipt = {
      id: `unrelated-record-${sequence}`,
      _version: 1,
      created_by: "alice",
      created_at: "2026-04-12T09:00:00.000Z",
    };
    return [
      platform.env.DB.prepare(
        "INSERT INTO studio_requests(tenant_id,request_key,fingerprint,response) VALUES(?,?,?,?)",
      ).bind(
        tenant,
        requestKey,
        "fingerprint",
        JSON.stringify({ result: { data: receipt } }),
      ),
      platform.env.DB.prepare(
        "INSERT INTO studio_file_drafts(id,tenant_id,object_name,field_name,name,mime,size,storage_key,expires_at,created_by,create_request_key) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      ).bind(
        id,
        tenant,
        object,
        "contract",
        "unrelated.pdf",
        "application/pdf",
        6,
        `${tenant}/temporary/${id}`,
        new Date(Date.now() + 60_000).toISOString(),
        "alice",
        requestKey,
      ),
    ];
  }).flat();
  for (
    let offset = 0;
    offset < unrelatedReceiptStatements.length;
    offset += 100
  ) {
    await platform.env.DB.batch(
      unrelatedReceiptStatements.slice(offset, offset + 100),
    );
  }
  const keysetResponse = await alice(
    `/file-drafts/${object}?recordId=${keysetRecord.id}`,
  );
  expect(keysetResponse.status).toBe(200);
  expect(
    ((await keysetResponse.json()) as { data: Array<{ id: string }> }).data,
  ).toEqual([expect.objectContaining({ id: "zzzz-keyset-target-draft" })]);

  const expiredId = crypto.randomUUID();
  await platform.env.DB.prepare(
    "INSERT INTO studio_file_drafts(id,tenant_id,object_name,field_name,name,mime,size,storage_key,expires_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)",
  )
    .bind(
      expiredId,
      tenant,
      object,
      "contract",
      "expired.pdf",
      "application/pdf",
      4,
      `${tenant}/temporary/${expiredId}`,
      "2000-01-01T00:00:00.000Z",
      "alice",
    )
    .run();
  let recordLookups = 0;
  const db = new Proxy(platform.env.DB, {
    get(target, key) {
      if (key === "prepare")
        return (query: string) => {
          if (query.includes("FROM studio_records")) recordLookups++;
          return target.prepare(query);
        };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const allDrafts = await scopedReadWriteApp(
    "alice",
    db,
  )(`/file-drafts/${object}`);
  expect(allDrafts.status).toBe(200);
  const allDraftsBody = (await allDrafts.json()) as {
    data: Array<{ recordId: string }>;
  };
  expect(allDraftsBody.data.map((draft) => draft.recordId).sort()).toEqual([
    keysetRecord.id,
    receiptRecord.id,
  ]);
  expect(recordLookups).toBeLessThanOrEqual(3);
  const retainedExpired = await platform.env.DB.prepare(
    "SELECT id FROM studio_file_drafts WHERE tenant_id=? AND id=?",
  )
    .bind(tenant, expiredId)
    .first();
  expect(retainedExpired).not.toBeNull();
});

it("recovers a readable targeted draft after a full page of hidden drafts", async () => {
  const recordId = "targeted-draft-page-record";
  const visibleDraftId = "zz-visible-targeted-draft";
  const expiresAt = new Date(Date.now() + 60 * 60_000).toISOString();
  const db = platform.env.DB;
  await db
    .prepare(
      "INSERT INTO studio_records(tenant_id,id,object_name,data,created_by) VALUES(?,?,?,?,?)",
    )
    .bind(
      tenant,
      recordId,
      object,
      JSON.stringify({ region: "north" }),
      "alice",
    )
    .run();
  const draft = (id: string, field: string) =>
    db
      .prepare(
        "INSERT INTO studio_file_drafts(id,tenant_id,object_name,field_name,name,mime,size,storage_key,expires_at,created_by,target_record_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      )
      .bind(
        id,
        tenant,
        object,
        field,
        "draft.pdf",
        "application/pdf",
        10,
        `${tenant}/temporary/${id}`,
        expiresAt,
        "alice",
        recordId,
      );
  await db.batch(
    Array.from({ length: 100 }, (_, index) =>
      draft(`targeted-hidden-${String(index).padStart(3, "0")}`, "restricted"),
    ),
  );
  await draft(visibleDraftId, "contract").run();

  const response = await scopedReadWriteApp("alice")(
    `/file-drafts/${object}?recordId=${recordId}`,
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    data: [{ id: visibleDraftId, field: "contract", recordId }],
  });
});

it("allows a trusted unscoped draft to resume from a legacy null-creator receipt", async () => {
  const app = createStudioApp(tenant, { principalId: "legacy-actor" });
  const key = "legacy-null-creator-receipt";
  const form = new FormData();
  form.set("field", "contract");
  form.set("createRequestKey", key);
  form.set(
    "file",
    new File(["legacy"], "legacy.pdf", { type: "application/pdf" }),
  );
  const uploaded = await app.request(
    `/api/file-drafts/${object}`,
    { method: "POST", body: form },
    platform.env,
  );
  expect(uploaded.status).toBe(201);
  const created = {
    id: "legacy-null-creator-record",
    _version: 1,
    created_by: null,
    created_at: "2026-04-11T10:00:00.000Z",
  };
  await platform.env.DB.prepare(
    "INSERT INTO studio_records(tenant_id,id,object_name,data,created_at) VALUES(?,?,?,?,?)",
  )
    .bind(
      tenant,
      created.id,
      object,
      JSON.stringify({ region: "north" }),
      created.created_at,
    )
    .run();
  await platform.env.DB.prepare(
    "INSERT INTO studio_requests(tenant_id,request_key,fingerprint,response) VALUES(?,?,?,?)",
  )
    .bind(
      tenant,
      key,
      "fingerprint",
      JSON.stringify({ result: { data: created } }),
    )
    .run();
  const response = await app.request(
    `/api/file-drafts/${object}`,
    {},
    platform.env,
  );
  expect(response.status).toBe(200);
  expect(
    ((await response.json()) as { data: Array<{ recordId: string }> }).data,
  ).toEqual([expect.objectContaining({ recordId: created.id })]);
});

it("limits update drafts to their authorized record and lets the owner discard them", async () => {
  const alice = scopedApp("alice", "update");
  expect((await alice.upload({ recordId: "south" })).status).toBe(403);
  const { data: draft } = await result(
    await alice.upload({ recordId: "older" }),
    201,
  );
  const path = `/file/${draft.id}`;
  expect(
    (
      await alice.json(`/file-drafts/${draft.id}/attach`, "POST", {
        recordId: "south",
        version: draft.version,
      })
    ).status,
  ).toBe(403);
  await result(
    await alice.json(path, "DELETE", {
      version: draft.version,
      draftOnly: true,
    }),
    200,
  );
  expect(
    await platform.env.FILES.head(`${tenant}/temporary/${draft.id}`),
  ).toBeNull();
});
