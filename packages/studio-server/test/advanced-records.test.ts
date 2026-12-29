import { migrationStatements } from "./migration-statements";
import { beforeAll, afterAll, it, expect } from "vitest";
import { getPlatformProxy } from "wrangler";
import { readFileSync, readdirSync } from "node:fs";
import app, { createStudioApp } from "../src/index";
import {
  makeConfig,
  validateRecord,
  objectSchema,
} from "@savia/studio-shared/metadata";
let platform: Awaited<ReturnType<typeof getPlatformProxy<any>>>;
const request = (path: string, method = "GET", body?: unknown, headers = {}) =>
  app.request(
    `http://localhost/api${path}`,
    {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    platform.env,
  );
async function json(
  path: string,
  method = "GET",
  body?: unknown,
  headers = {},
) {
  const r = await request(path, method, body, headers),
    d: any = await r.json();
  expect(r.status, JSON.stringify(d)).toBeLessThan(300);
  return d;
}
beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  for (const name of readdirSync("migrations")
    .filter((n) => n.endsWith(".sql"))
    .sort())
    for (const sql of migrationStatements(
      readFileSync(`migrations/${name}`, "utf8"),
    ))
      await platform.env.DB.prepare(sql).run();
  await json("/bootstrap", "POST");
});
afterAll(async () => platform?.dispose());
it("idempotency replays the same create, rejects key reuse and unique collisions", async () => {
  await json("/objects", "POST", {
    name: "unique_item",
    label: "Items",
    config: makeConfig({
      name: {
        type: "Textbox",
        label: "Nombre",
        required: true,
        config: { unique: true },
      },
      amount: { type: "Number", label: "Valor" },
    }),
  });
  const headers = { "Idempotency-Key": "retry-key-123" };
  const first = (
    await json("/records/unique_item", "POST", { name: "Alpha" }, headers)
  ).data;
  // A new rule must not act retroactively when an earlier receipt is retried.
  await json("/automations", "POST", {
    name: "Late rule",
    object_name: "unique_item",
    config: {
      field: "name",
      value: "Alpha",
      title: "Retried record",
      dueDays: 0,
      owner: "Team",
    },
  });
  expect(
    (await json("/records/unique_item", "POST", { name: "Alpha" }, headers))
      .data.id,
  ).toBe(first.id);
  expect(
    (await request("/records/unique_item", "POST", { name: "Beta" }, headers))
      .status,
  ).toBe(409);
  expect(
    (await request("/records/unique_item", "POST", { name: " alpha " })).status,
  ).toBe(409);
  expect((await json("/records/unique_item")).total).toBe(1);
  expect((await json(`/tasks?record=${first.id}`)).data).toHaveLength(0);
  const peer = createStudioApp("demo", { principalId: "other-user" });
  const replay = await peer.request(
    "/api/records/unique_item",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ name: "Alpha" }),
    },
    platform.env,
  );
  expect(replay.status).toBe(409);
  expect(await replay.text()).not.toContain(first.id);
});
it("replays an object creation receipt only for the same payload and incarnation", async () => {
  const name = "creation_receipt_item";
  const key = crypto.randomUUID();
  const payload = {
    name,
    label: "Receipt item",
    config: makeConfig({ value: { type: "Textbox", label: "Value" } }),
  };
  const headers = { "X-Savia-Collection-Create-Key": key };
  const created = (await json("/objects", "POST", payload, headers)).data;
  const replayed = (await json("/objects", "POST", payload, headers)).data;
  expect(replayed).toMatchObject({
    name: created.name,
    created_at: created.created_at,
    version: created.version,
  });
  expect(created).not.toHaveProperty("creation_id");

  expect(
    (
      await request(
        "/objects",
        "POST",
        { ...payload, label: "Different payload" },
        headers,
      )
    ).status,
  ).toBe(409);

  const deletionPreview = (await json(`/objects/${name}/deletion-preview`))
    .data;
  await json(`/objects/${name}`, "DELETE", {
    deletionToken: deletionPreview.token,
  });
  const replacement = (await json("/objects", "POST", payload)).data;
  expect(replacement).not.toHaveProperty("creation_id");
  expect((await request("/objects", "POST", payload, headers)).status).toBe(
    409,
  );
});
it("replays a keyed collection create after its concurrent transaction commits", async () => {
  const payload = {
    name: "concurrent_creation_receipt",
    label: "Concurrent receipt",
    config: makeConfig({ value: { type: "Textbox", label: "Value" } }),
  };
  const headers = { "X-Savia-Collection-Create-Key": crypto.randomUUID() };
  const [first, second] = await Promise.all([
    request("/objects", "POST", payload, headers),
    request("/objects", "POST", payload, headers),
  ]);
  const [firstBody, secondBody] = await Promise.all([
    first.json() as Promise<any>,
    second.json() as Promise<any>,
  ]);
  expect([first.status, second.status]).toEqual([201, 201]);
  expect(secondBody.data.created_at).toBe(firstBody.data.created_at);
});
it("does not adopt a preexisting same-shaped collection without a receipt", async () => {
  const payload = {
    name: "preexisting_creation_target",
    label: "Existing target",
    config: makeConfig({ value: { type: "Textbox", label: "Value" } }),
  };
  const existing = (await json("/objects", "POST", payload)).data;
  const response = await request("/objects", "POST", payload, {
    "X-Savia-Collection-Create-Key": crypto.randomUUID(),
  });
  expect(response.status).toBe(409);
  expect(
    await platform.env.DB.prepare(
      "SELECT COUNT(*) AS count FROM studio_object_creation_receipts WHERE tenant_id=? AND object_name=?",
    )
      .bind("demo", existing.name)
      .first(),
  ).toEqual({ count: 0 });
});
it("checks collection authorization before replaying an existing creation receipt", async () => {
  const payload = {
    name: "creation_receipt_access_check",
    label: "Receipt access check",
    config: makeConfig({ value: { type: "Textbox", label: "Value" } }),
  };
  const key = crypto.randomUUID();
  await json("/objects", "POST", payload, {
    "X-Savia-Collection-Create-Key": key,
  });
  await platform.env.DB.prepare(
    `INSERT INTO studio_object_creation_receipts
       (tenant_id,principal_id,request_key,request_hash,object_name,object_creation_id)
     SELECT tenant_id,?,request_key,request_hash,object_name,object_creation_id
       FROM studio_object_creation_receipts WHERE request_key=? LIMIT 1`,
  )
    .bind("operator", key)
    .run();

  const protectedApp = createStudioApp("demo", {
    principalId: "operator",
    accessPolicy: {
      principalId: "operator",
      scope: "tenant:demo",
      revision: 1,
      grants: [],
    },
  });
  const response = await protectedApp.request(
    "http://localhost/api/objects",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Savia-Collection-Create-Key": key,
      },
      body: JSON.stringify(payload),
    },
    platform.env,
  );
  expect(response.status).toBe(403);
});
it("concurrent edits cannot overwrite one another; stale deletion cannot erase newer edits", async () => {
  const first = (await json("/records/unique_item")).data[0];
  const results = await Promise.all([
    request(`/records/unique_item/${first.id}`, "PATCH", {
      amount: 10,
      _version: first._version,
    }),
    request(`/records/unique_item/${first.id}`, "PATCH", {
      amount: 20,
      _version: first._version,
    }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(
    (await request(`/records/unique_item/${first.id}?version=1`, "DELETE"))
      .status,
  ).toBe(409);
  expect(
    (await request(`/records/unique_item/${first.id}`, "PATCH", { amount: 0 }))
      .status,
  ).toBe(428);
});
it("trash is recoverable and restore rechecks uniqueness", async () => {
  const r = (await json("/records/unique_item")).data[0];
  await json(`/records/unique_item/${r.id}?version=${r._version}`, "DELETE");
  expect((await json("/records/unique_item")).total).toBe(0);
  const trash = (await json("/records/unique_item?trash=true")).data[0];
  const collision = (
    await json("/records/unique_item", "POST", { name: "ALPHA" })
  ).data;
  expect(
    (
      await request(`/records/unique_item/${r.id}/restore`, "POST", {
        version: trash._version,
      })
    ).status,
  ).toBe(409);
  await json(`/records/unique_item/${collision.id}?version=1`, "DELETE");
  expect(
    (
      await json(`/records/unique_item/${r.id}/restore`, "POST", {
        version: trash._version,
      })
    ).data.name,
  ).toBe("Alpha");
});
it("previews rename, preserves data on publish and restores archived fields", async () => {
  const original = (
    await json("/objects", "POST", {
      name: "schema_item",
      label: "Schema",
      config: makeConfig({
        name: { type: "Textbox", label: "Nombre", required: true },
        legacy: { type: "Textbox", label: "Anterior" },
      }),
    })
  ).data;
  const r = (
    await json("/records/schema_item", "POST", {
      name: "Demo",
      legacy: "Valor conservado",
    })
  ).data;
  const next = {
    ...original,
    config: makeConfig({
      name: original.config.fields.name,
      renamed: { ...original.config.fields.legacy, label: "Nuevo" },
    }),
  };
  const migration = { rename: { legacy: "renamed" } };
  expect(
    (
      await json("/objects/schema_item/preview", "POST", {
        object: next,
        migration,
      })
    ).data,
  ).toMatchObject({ valid: true, total: 1, changed: 1 });
  const published = (
    await json("/objects/schema_item", "PUT", { ...next, migration })
  ).data;
  expect(published.version).toBe(2);
  expect((await json(`/records/schema_item/${r.id}`)).data.renamed).toBe(
    "Valor conservado",
  );
  expect(
    (await request("/records/schema_item?q=conservado&searchField=legacy"))
      .status,
  ).toBe(422);
  expect(
    (await json("/records/schema_item?q=conservado&searchField=renamed")).data,
  ).toHaveLength(1);
  const exportQuery = new URLSearchParams({
    q: "conservado",
    searchField: "legacy",
    columns: '["renamed"]',
    headers: '["Nuevo"]',
  });
  expect((await request(`/export/schema_item?${exportQuery}`)).status).toBe(
    422,
  );
  await json("/objects/schema_item/restore", "POST", {
    version: 2,
    targetVersion: 1,
  });
  const restored = (await json(`/records/schema_item/${r.id}`)).data;
  expect(restored.legacy).toBe("Valor conservado");
  expect(restored.renamed).toBeUndefined();
});
it("reports stale schema previews and writes before validating obsolete field migrations", async () => {
  const original = (
    await json("/objects", "POST", {
      name: "schema_conflict",
      label: "Schema conflict",
      config: makeConfig({
        name: { type: "Textbox", label: "Name" },
        legacy: { type: "Textbox", label: "Legacy" },
      }),
    })
  ).data;
  const record = (
    await json("/records/schema_conflict", "POST", {
      name: "Before",
      legacy: "kept",
    })
  ).data;
  const concurrent = await json("/objects/schema_conflict", "PUT", {
    ...original,
    config: makeConfig({
      name: original.config.fields.name,
      renamed: original.config.fields.legacy,
    }),
    migration: { rename: { legacy: "renamed" } },
  });
  expect(concurrent.data.version).toBe(2);

  const staleDefinition = {
    ...original,
    config: makeConfig({ name: original.config.fields.name }),
  };
  const staleMigration = { rename: {}, drop: [] };
  const preview = await request("/objects/schema_conflict/preview", "POST", {
    object: staleDefinition,
    migration: staleMigration,
  });
  const previewError: any = await preview.json();
  expect(preview.status, JSON.stringify(previewError)).toBe(409);
  expect(previewError).toMatchObject({
    code: "SCHEMA_VERSION_CONFLICT",
    error: expect.any(String),
  });

  const staleRename = await request(
    "/objects/schema_conflict/preview",
    "POST",
    {
      object: {
        ...staleDefinition,
        config: makeConfig({
          name: original.config.fields.name,
          custom: { type: "Textbox", label: "Custom" },
        }),
      },
      migration: { rename: { legacy: "custom" }, drop: ["renamed"] },
    },
  );
  const renameError: any = await staleRename.json();
  expect(staleRename.status, JSON.stringify(renameError)).toBe(409);
  expect(renameError.code).toBe("SCHEMA_VERSION_CONFLICT");

  const stalePut = await request("/objects/schema_conflict", "PUT", {
    ...staleDefinition,
    migration: staleMigration,
  });
  const putError: any = await stalePut.json();
  expect(stalePut.status, JSON.stringify(putError)).toBe(409);
  expect(putError).toMatchObject({
    code: "SCHEMA_VERSION_CONFLICT",
    error: expect.any(String),
  });

  const staleRestore = await request(
    "/objects/schema_conflict/restore",
    "POST",
    {
      version: original.version,
      targetVersion: original.version,
    },
  );
  const restoreError: any = await staleRestore.json();
  expect(staleRestore.status, JSON.stringify(restoreError)).toBe(409);
  expect(restoreError).toMatchObject({
    code: "SCHEMA_VERSION_CONFLICT",
    error: expect.any(String),
  });

  const sameVersionInvalid = await request("/objects/schema_conflict", "PUT", {
    ...concurrent.data,
    config: makeConfig({ name: concurrent.data.config.fields.name }),
    migration: {},
  });
  expect(sameVersionInvalid.status).toBe(422);

  const versionlessPreview = await json(
    "/objects/schema_conflict/preview",
    "POST",
    {
      object: { ...concurrent.data, version: undefined },
      migration: {},
    },
  );
  expect(versionlessPreview.data.valid).toBe(true);
  expect(
    (await json(`/records/schema_conflict/${record.id}`)).data,
  ).toMatchObject({ name: "Before", renamed: "kept" });
  expect(
    (await json("/objects/schema_conflict/versions")).data.map(
      (version: any) => version.version,
    ),
  ).toEqual([2, 1]);
});
it("rejects native form writes and restores from a deleted screen identity", async () => {
  const name = `schema_identity_${crypto.randomUUID().replaceAll("-", "")}`;
  const config = makeConfig({
    name: { type: "Textbox", label: "Name" },
  });
  const originalReceipt = (
    await json("/objects", "POST", {
      name,
      label: "Original",
      config,
      created_at: "1900-01-01T00:00:00.000Z",
    })
  ).data;
  expect(originalReceipt.created_at).not.toBe("1900-01-01T00:00:00.000Z");
  expect(
    (await json("/objects")).data.find((object: any) => object.name === name)
      .created_at,
  ).toBe(originalReceipt.created_at);
  await platform.env.DB.prepare(
    "UPDATE studio_objects SET created_at=? WHERE tenant_id=? AND name=?",
  )
    .bind("2020-01-01T00:00:00.000Z", "demo", name)
    .run();
  const original = (await json("/objects")).data.find(
    (object: any) => object.name === name,
  );

  const deletion = (await json(`/objects/${name}/deletion-preview`)).data;
  expect(
    (
      await request(`/objects/${name}`, "DELETE", {
        deletionToken: deletion.token,
      })
    ).status,
  ).toBe(200);
  const replacementReceipt = (
    await json("/objects", "POST", { name, label: "Replacement", config })
  ).data;
  expect(
    (await json("/objects")).data.find((object: any) => object.name === name)
      .created_at,
  ).toBe(replacementReceipt.created_at);
  await platform.env.DB.prepare(
    "UPDATE studio_objects SET created_at=? WHERE tenant_id=? AND name=?",
  )
    .bind("2099-01-01T00:00:00.000Z", "demo", name)
    .run();
  const current = (await json("/objects")).data.find(
    (object: any) => object.name === name,
  );
  expect(current.version).toBe(original.version);
  expect(current.created_at).not.toBe(original.created_at);

  const stalePreview = await request(`/objects/${name}/preview`, "POST", {
    object: { ...original, label: "Stale draft" },
    migration: {},
  });
  const previewError: any = await stalePreview.json();
  expect(stalePreview.status, JSON.stringify(previewError)).toBe(409);
  expect(previewError).toMatchObject({
    code: "SCHEMA_VERSION_CONFLICT",
    error: expect.any(String),
  });

  const staleRestore = await request(`/objects/${name}/restore`, "POST", {
    version: current.version,
    targetVersion: current.version,
    created_at: original.created_at,
  });
  const restoreError: any = await staleRestore.json();
  expect(staleRestore.status, JSON.stringify(restoreError)).toBe(409);
  expect(restoreError.code).toBe("SCHEMA_VERSION_CONFLICT");

  const stalePut = await request(`/objects/${name}`, "PUT", {
    ...original,
    label: "Stale draft",
    migration: {},
  });
  const putError: any = await stalePut.json();
  expect(stalePut.status, JSON.stringify(putError)).toBe(409);
  expect(putError.code).toBe("SCHEMA_VERSION_CONFLICT");

  const unchanged = (await json("/objects")).data.find(
    (object: any) => object.name === name,
  );
  expect(unchanged).toMatchObject({
    label: "Replacement",
    version: current.version,
    created_at: current.created_at,
  });
  const published = await json(`/objects/${name}`, "PUT", {
    ...current,
    label: "Replacement updated",
    migration: {},
  });
  expect(published.data).toMatchObject({
    label: "Replacement updated",
    version: current.version + 1,
    created_at: current.created_at,
  });
  const restored = await json(`/objects/${name}/restore`, "POST", {
    version: published.data.version,
    targetVersion: current.version,
    created_at: current.created_at,
  });
  expect(restored.data).toMatchObject({
    version: published.data.version + 1,
    created_at: current.created_at,
  });
});
it("combines numeric filters and groups across 1000 records with complete pagination", async () => {
  await json("/objects", "POST", {
    name: "volume",
    label: "Volumen",
    config: makeConfig({
      name: { type: "Textbox", label: "Nombre" },
      amount: { type: "Number", label: "Valor" },
      status: {
        type: "Dropdown",
        label: "Estado",
        options: [
          { value: "Open", label: "Open" },
          { value: "Won", label: "Won" },
        ],
      },
    }),
  });
  for (let offset = 0; offset < 1000; offset += 100)
    await platform.env.DB.batch(
      Array.from({ length: 100 }, (_, j) => {
        const n = offset + j;
        return platform.env.DB.prepare(
          "INSERT INTO studio_records(id,tenant_id,object_name,data) VALUES (?,?,?,?)",
        ).bind(
          `volume-${String(n).padStart(4, "0")}`,
          "demo",
          "volume",
          JSON.stringify({
            name: `Registro ${n}`,
            amount: n,
            status: n % 2 ? "Won" : "Open",
          }),
        );
      }),
    );
  const filters = JSON.stringify({
    logic: "and",
    conditions: [
      { field: "amount", op: "gte", value: 800 },
      { field: "status", op: "eq", value: "Won" },
    ],
  });
  const started = performance.now();
  const result = await json(
    "/records/volume?" +
      new URLSearchParams({
        filters,
        sort: "amount",
        order: "DESC",
        perPage: "25",
        page: "2",
      }),
  );
  const elapsed = performance.now() - started;
  expect(result.total).toBe(100);
  expect(result.data[0].amount).toBe(949);
  expect(result.data).toHaveLength(25);
  const grouped = await json(
    "/records/volume/summary?" +
      new URLSearchParams({ group: "status", filters }),
  );
  expect(grouped.data).toEqual([{ value: "Won", count: 100, amount: 0 }]);
  console.log(
    `D1 local: filtro + orden + página sobre 1000 registros: ${elapsed.toFixed(1)} ms`,
  );
});
it("validates defaults, conditional requirements, formulas and field sections", () => {
  const o: any = {
    name: "rule_item",
    label: "Reglas",
    description: "",
    config: makeConfig({
      name: { type: "Textbox", label: "Nombre", defaultValue: "Nuevo" },
      qty: { type: "Number", label: "Cantidad", defaultValue: 2 },
      price: { type: "Number", label: "Precio" },
      total: {
        type: "Number",
        label: "Total",
        config: { formula: { op: "product", fields: ["qty", "price"] } },
      },
      reason: {
        type: "Textbox",
        label: "Motivo",
        config: { requiredWhen: { field: "price", op: "gt", value: 100 } },
      },
    }),
  };
  expect(validateRecord(o, { price: 50, total: 999 }).data).toMatchObject({
    name: "Nuevo",
    qty: 2,
    total: 100,
  });
  expect(validateRecord(o, { price: 101 }).errors.reason).toBeTruthy();
  o.config.fields.name.config = { section: "missing" };
  expect(objectSchema.safeParse(o).success).toBe(false);
});

it("persists wizard metadata, rejects invalid steps and still validates the whole record on the API", async () => {
  const example = JSON.parse(
    readFileSync("examples/wizard-object.json", "utf8"),
  );
  const created = (await json("/objects", "POST", example)).data;
  expect(created.config.studio.wizard.steps).toHaveLength(3);
  expect(
    (
      await request("/records/guided_request", "POST", {
        name: "Solo paso uno",
        kind: "Proyecto",
      })
    ).status,
  ).toBe(422);
  const record = (
    await json("/records/guided_request", "POST", {
      name: "Completa",
      kind: "Proyecto",
      email: "wizard@example.com",
      amount: 100,
    })
  ).data;
  expect(record.email).toBe("wizard@example.com");
  const invalid = structuredClone(created);
  invalid.config.fields.email.config.step = "missing";
  expect(
    (await request("/objects/guided_request", "PUT", invalid)).status,
  ).toBe(422);
  const metadata = (await json("/objects")).data.find(
    (o: any) => o.name === "guided_request",
  );
  expect(metadata.config.fields.email.config.step).toBe("contact");
  const history = (await json("/objects/guided_request/versions")).data;
  expect(history[0].config.studio.wizard.steps[2].id).toBe("terms");
});

it("reopens a saved No filter and returns exactly the record with boolean false", async () => {
  const name = "saved_toggle";
  await json("/objects", "POST", {
    name,
    label: "Flags",
    config: makeConfig({
      title: { type: "Textbox", label: "Title" },
      active: { type: "Toggle", label: "Active" },
    }),
  });
  await json("/records/" + name, "POST", { title: "Yes", active: true });
  const no = await json("/records/" + name, "POST", {
    title: "No",
    active: false,
  });
  const filters = {
    logic: "and",
    conditions: [{ field: "active", op: "eq", value: false }],
  };
  await json("/views/" + name, "POST", {
    name: "Disabled",
    config: { filters },
  });
  const saved = (await json("/views/" + name)).data[0].config.filters;
  expect(saved).toEqual(filters);
  const records = await json(
    "/records/" +
      name +
      "?" +
      new URLSearchParams({ filters: JSON.stringify(saved) }),
  );
  expect(records.data.map((record: { id: string }) => record.id)).toEqual([
    no.data.id,
  ]);
});
