import { migrationStatements } from "./migration-statements";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { readFileSync, readdirSync } from "node:fs";
import app, { createStudioApp } from "../src/index";
import { makeConfig } from "@savia/studio-shared/metadata";
import { exampleOpenApi } from "@savia/studio-shared/seed";
import { OFFICE_FORMATS } from "@savia/studio-shared/office";
let platform: Awaited<
  ReturnType<
    typeof getPlatformProxy<{
      DB: D1Database;
      FILES: R2Bucket;
      POC_LOCAL: string;
    }>
  >
>;
const request = (
  path: string,
  method = "GET",
  data?: unknown,
  headers?: Record<string, string>,
  bindings = platform.env,
) =>
  app.request(
    "http://localhost/api" + path,
    {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    },
    bindings,
  );
async function json(path: string, method = "GET", data?: unknown) {
  const res = await request(path, method, data);
  const body: any = await res.json();
  expect(res.status, JSON.stringify(body)).toBeLessThan(300);
  return body;
}
beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  for (const migration of readdirSync("migrations")
    .filter((n) => n.endsWith(".sql"))
    .sort())
    for (const sql of migrationStatements(
      readFileSync(`migrations/${migration}`, "utf8"),
    ))
      await platform.env.DB.prepare(sql).run();
  await json("/bootstrap", "POST");
});
afterAll(async () => {
  await platform?.dispose();
});
describe("Hono + real isolated D1", () => {
  it("seeds idempotently and ignores tenant IDs supplied by clients", async () => {
    const seeded = await request("/bootstrap", "POST");
    expect(seeded.status).toBe(200);
    expect(seeded.headers.has("X-Savia-Bootstrap-Replica")).toBe(false);
    expect((await json("/objects")).data).toHaveLength(5);
    await platform.env.DB.prepare(
      "INSERT INTO studio_objects(tenant_id,name,label,config) VALUES (?,?,?,?)",
    )
      .bind(
        "other",
        "private",
        "Private",
        JSON.stringify(
          makeConfig({ name: { type: "Textbox", label: "Name" } }),
        ),
      )
      .run();
    const result: any = await (
      await request("/objects", "GET", undefined, { "X-Tenant-Id": "other" })
    ).json();
    expect(result.data.some((o: any) => o.name === "private")).toBe(false);
    expect((await request("/records/private")).status).toBe(404);
  });
  it("creates unknown object and complete CRUD with numeric ordering and pagination", async () => {
    await json("/objects", "POST", {
      name: "vehicle",
      label: "Vehículos",
      config: makeConfig({
        name: { type: "Textbox", label: "Placa", required: true },
        price: { type: "Number", label: "Precio" },
      }),
    });
    const first = (
      await json("/records/vehicle", "POST", { name: "TESTONE", price: 100 })
    ).data;
    const second = (
      await json("/records/vehicle", "POST", { name: "TESTTWO", price: 9 })
    ).data;
    expect(
      (await request("/records/vehicle", "POST", { price: "bad" })).status,
    ).toBe(422);
    expect(
      (await json("/records/vehicle?sort=price&order=ASC&perPage=1")).data[0]
        .id,
    ).toBe(second.id);
    expect((await json("/records/vehicle?q=TESTONE")).total).toBe(1);
    await json(`/records/vehicle/${first.id}`, "PATCH", {
      price: 250,
      _version: first._version,
    });
    expect((await json(`/records/vehicle/${first.id}`)).data.price).toBe(250);
    await json(`/records/vehicle/${first.id}?version=2`, "DELETE");
    expect((await request(`/records/vehicle/${first.id}`)).status).toBe(404);
  });
  it("persists form changes and rejects changes that invalidate existing data", async () => {
    const before = (await json("/objects")).data.find(
      (o: any) => o.name === "vehicle",
    );
    const updated = {
      ...before,
      config: makeConfig({
        ...before.config.fields,
        color: { type: "Textbox", label: "Color" },
      }),
    };
    await json("/objects/vehicle", "PUT", updated);
    expect(
      (await json("/objects")).data.find((o: any) => o.name === "vehicle")
        .config.fields.color.label,
    ).toBe("Color");
    updated.version = 2;
    updated.config.fields.color.required = true;
    expect((await request("/objects/vehicle", "PUT", updated)).status).toBe(
      409,
    );
  });
  it("validates relations and blocks dangling references on deletion", async () => {
    expect(
      (
        await request("/records/contact", "POST", {
          name: "Test",
          email: "test@example.com",
          account: "missing",
        })
      ).status,
    ).toBe(422);
    expect(
      (await request("/records/account/a1?version=1", "DELETE")).status,
    ).toBe(409);
  });
  it("persists pipeline stages and saved views", async () => {
    await json("/records/opportunity/o1", "PATCH", {
      stage: "Ganada",
      _version: 1,
    });
    expect(
      (await json("/records/opportunity?stage=Ganada")).data.some(
        (r: any) => r.id === "o1",
      ),
    ).toBe(true);
    await json("/views/opportunity", "POST", {
      name: "Ganadas",
      config: {
        q: "Proyecto",
        searchField: "name",
        stage: "Ganada",
        columnOrder: ["amount", "name"],
        columnAliases: { name: "Oportunidad" },
      },
    });
    const savedView = (await json("/views/opportunity")).data[0];
    expect(savedView.name).toBe("Ganadas");
    expect(savedView.config).toMatchObject({
      q: "Proyecto",
      searchField: "name",
      columnOrder: ["amount", "name"],
      columnAliases: { name: "Oportunidad" },
    });
  });
  it.each([
    { searchField: "removed_field" },
    { group: "removed_field" },
    { sort: { field: "removed_field", order: "ASC" } },
    { filters: { conditions: [{ field: "removed_field", op: "empty" }] } },
    { columns: ["__crm_integration"] },
  ])(
    "rejects a saved view with a field outside the collection (%j)",
    async (config) => {
      const response = await request("/views/opportunity", "POST", {
        name: "Invalid field",
        config,
      });
      expect(response.status).toBe(422);
    },
  );
  it("persists the default table configuration separately from named views", async () => {
    const objectName = `view_revision_${crypto.randomUUID().replaceAll("-", "")}`;
    await json("/objects", "POST", {
      name: objectName,
      label: "View revision",
      config: makeConfig({
        name: { type: "Textbox", label: "Name" },
        stage: { type: "Textbox", label: "Stage" },
      }),
    });
    const initial = await json(`/views/${objectName}`);
    expect(initial.defaultRevision).toEqual(expect.any(String));
    const savedConfig = {
      columns: ["name", "stage"],
      columnOrder: ["stage", "name"],
      columnAliases: { name: "Oportunidad" },
    };
    const saved = await request(`/views/${objectName}/default`, "PUT", {
      config: savedConfig,
      expectedRevision: initial.defaultRevision,
    });
    expect(saved.status).toBe(200);
    const receipt = (await saved.json()) as any;
    expect(receipt.data).toEqual({
      config: savedConfig,
      revision: expect.any(String),
    });
    const stale = await request(`/views/${objectName}/default`, "PUT", {
      config: {
        columns: ["name"],
        columnOrder: ["name"],
        columnAliases: {},
      },
      expectedRevision: initial.defaultRevision,
    });
    expect(stale.status).toBe(409);
    const views = await json("/views/opportunity");
    expect(views.data.map((view: any) => view.name)).not.toContain(
      "Configuración predeterminada",
    );
    const updatedViews = await json(`/views/${objectName}`);
    expect(updatedViews.default).toEqual({ config: savedConfig });
    expect(updatedViews.defaultRevision).toBe(receipt.data.revision);
    await json(`/objects/${objectName}`, "DELETE");
  });
  it("prevents overlapping first writes from creating duplicate default views", async () => {
    const objectName = `view_race_${crypto.randomUUID().replaceAll("-", "")}`;
    await json("/objects", "POST", {
      name: objectName,
      label: "View race",
      config: makeConfig({
        name: { type: "Textbox", label: "Name" },
        stage: { type: "Textbox", label: "Stage" },
      }),
    });

    let snapshotReads = 0;
    let releaseSnapshot!: () => void;
    const bothSnapshotsRead = new Promise<void>((resolve) => {
      releaseSnapshot = resolve;
    });
    const wrapStatement = (
      statement: D1PreparedStatement,
    ): D1PreparedStatement =>
      new Proxy(statement, {
        get(target, property, receiver) {
          const method = Reflect.get(target, property, receiver);
          if (property === "bind")
            return (...args: unknown[]) =>
              wrapStatement(method.apply(target, args));
          if (property === "first")
            return async (...args: unknown[]) => {
              const result = await method.apply(target, args);
              snapshotReads += 1;
              if (snapshotReads === 2) releaseSnapshot();
              await bothSnapshotsRead;
              return result;
            };
          return typeof method === "function" ? method.bind(target) : method;
        },
      });
    const db = new Proxy(platform.env.DB, {
      get(target, property, receiver) {
        if (property === "prepare")
          return (sql: string) =>
            /FROM studio_views/i.test(sql) && /name\s*=\s*\?/i.test(sql)
              ? wrapStatement(target.prepare(sql))
              : target.prepare(sql);
        const method = Reflect.get(target, property, receiver);
        return typeof method === "function" ? method.bind(target) : method;
      },
    });
    const bindings = { ...platform.env, DB: db };
    const writes = await Promise.all([
      request(
        `/views/${objectName}/default`,
        "PUT",
        {
          config: {
            columns: ["name"],
            columnOrder: ["name"],
            columnAliases: {},
          },
        },
        undefined,
        bindings,
      ),
      request(
        `/views/${objectName}/default`,
        "PUT",
        {
          config: {
            columns: ["stage"],
            columnOrder: ["stage"],
            columnAliases: {},
          },
        },
        undefined,
        bindings,
      ),
    ]);
    expect(writes.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(
      await platform.env.DB.prepare(
        "SELECT COUNT(*) AS total FROM studio_views WHERE tenant_id=? AND object_name=? AND name='__table_default__'",
      )
        .bind("demo", objectName)
        .first(),
    ).toEqual({ total: 1 });
    await json(`/objects/${objectName}`, "DELETE");
  });
  it("imports OpenAPI into a new dynamic resource and executes local HTTP action", async () => {
    const integration = (
      await json("/integrations", "POST", { document: exampleOpenApi })
    ).data;
    await json(`/integrations/${integration.id}/import`, "POST", {
      schema: "Quote",
      name: "quote",
    });
    const result = (
      await json("/records/quote", "POST", {
        name: "Proyecto",
        seats: 5,
        plan: "Profesional",
      })
    ).data;
    expect(result.seats).toBe(5);
    const quote = await json("/demo/quotes", "POST", {
      name: "Proyecto",
      email: "test@example.com",
      seats: 5,
      plan: "Profesional",
    });
    expect(quote.monthlyTotal).toBe(445000);
    expect(quote.demo).toBe(true);
    expect(
      (await json("/audit")).data.some(
        (r: any) => r.action === "integration.executed",
      ),
    ).toBe(true);
  });
  it("rejects invalid names and arbitrary sort expressions", async () => {
    expect(
      (
        await request(
          "/records/opportunity?sort=" +
            encodeURIComponent("name'); DROP TABLE studio_records; --"),
        )
      ).status,
    ).toBe(400);
  });
});

it("persists screen removal and creation mode without removing records, then restores navigation", async () => {
  let object = (
    await json("/objects", "POST", {
      name: "screen_test",
      label: "Pantalla de prueba",
      description: "",
      config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
    })
  ).data;
  const record = (
    await json("/records/screen_test", "POST", { name: "Dato conservado" })
  ).data;
  const original = object;
  object = (
    await json("/objects/screen_test", "PUT", {
      ...object,
      config: {
        ...object.config,
        studio: { screen: { hidden: true, createMode: "page" } },
      },
    })
  ).data;
  const persisted = (await json("/objects")).data.find(
    (o: any) => o.name === "screen_test",
  );
  expect(persisted.config.studio.screen).toEqual({
    hidden: true,
    createMode: "page",
  });
  expect((await json(`/records/screen_test/${record.id}`)).data.name).toBe(
    "Dato conservado",
  );
  expect((await request("/objects/screen_test", "PUT", original)).status).toBe(
    409,
  );
  object = (
    await json("/objects/screen_test", "PUT", {
      ...object,
      config: {
        ...object.config,
        studio: { screen: { hidden: false, createMode: "modal" } },
      },
    })
  ).data;
  expect(object.config.studio.screen).toEqual({
    hidden: false,
    createMode: "modal",
  });
});

it("patches screen metadata without publishing the full schema", async () => {
  const created = (
    await json("/objects", "POST", {
      name: "screen_patch",
      label: "Pantalla parche",
      description: "",
      config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
    })
  ).data;
  const patched = (
    await json(`/objects/${created.name}/screen`, "PATCH", {
      hidden: true,
      createMode: "page",
      version: created.version ?? 1,
    })
  ).data;
  expect(patched.config.studio.screen).toEqual({
    hidden: true,
    createMode: "page",
  });
  await json(`/objects/${created.name}`, "DELETE");
});

it("rejects screen metadata patches from a replaced screen identity", async () => {
  const original = (
    await json("/objects", "POST", {
      name: "screen_replaced_patch",
      label: "Original",
      description: "",
      config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
    })
  ).data;
  await json(`/objects/${original.name}`, "DELETE");
  const replacement = (
    await json("/objects", "POST", {
      name: original.name,
      label: "Replacement",
      description: "",
      config: makeConfig({ name: { type: "Textbox", label: "Reemplazo" } }),
    })
  ).data;
  const replacementCreatedAt = "2026-11-30T00:00:00.000Z";
  await platform.env.DB.prepare(
    "UPDATE studio_objects SET created_at=? WHERE tenant_id=? AND name=?",
  )
    .bind(replacementCreatedAt, "demo", original.name)
    .run();
  expect(replacement.version).toBe(original.version);
  expect(replacement.created_at).not.toBe(original.created_at);

  const response = await request(`/objects/${original.name}/screen`, "PATCH", {
    version: original.version,
    created_at: original.created_at,
    hidden: true,
  });
  expect(response.status).toBe(409);
  const current = (await json("/objects")).data.find(
    (entry: any) => entry.name === original.name,
  );
  expect(current.label).toBe("Replacement");
  expect(current.created_at).toBe(replacementCreatedAt);
  expect(current.config.studio?.screen).toBeUndefined();
  const accepted = await json(`/objects/${original.name}/screen`, "PATCH", {
    version: replacement.version,
    created_at: replacementCreatedAt,
    hidden: true,
  });
  expect(accepted.data.created_at).toBe(replacementCreatedAt);
  expect(accepted.data.config.studio?.screen).toEqual({ hidden: true });
  await json(`/objects/${original.name}`, "DELETE");
});

it("persists a page's sidebar section and Lucide icon", async () => {
  const created = (
    await json("/objects", "POST", {
      name: "screen_navigation",
      label: "Configuración",
      description: "",
      config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
    })
  ).data;
  const patched = (
    await json(`/objects/${created.name}/screen`, "PATCH", {
      section: "administration",
      icon: "settings-2",
      version: created.version ?? 1,
    })
  ).data;

  expect(patched.config.studio.screen).toMatchObject({
    section: "administration",
    icon: "settings-2",
  });
  await json(`/objects/${created.name}`, "DELETE");
});

it("persists menu layout with empty sections and skips stale screen names", async () => {
  const created = (
    await json("/objects", "POST", {
      name: "layout_a",
      label: "Layout A",
      description: "",
      config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
    })
  ).data;
  const layout = (
    await json("/objects/reorder", "PUT", {
      layout: {
        version: 1,
        blocks: [
          {
            kind: "section",
            id: "menu_sales",
            label: "Nueva sección",
            screens: [],
          },
          {
            kind: "ungrouped",
            screens: [created.name, "missing_screen"],
          },
        ],
      },
    })
  ).data;
  expect(layout.blocks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "section",
        label: "Nueva sección",
        screens: [],
      }),
    ]),
  );
  const persisted = (await json("/objects")).data.find(
    (item: any) => item.name === created.name,
  );
  expect(persisted.config.studio.screen.order).toBe(0);
  await json(`/objects/${created.name}`, "DELETE");
});

it("returns a read-only menu revision and rejects a stale menu save", async () => {
  const names = ["menu_rev_a", "menu_rev_b"];
  for (const name of names)
    await json("/objects", "POST", {
      name,
      label: name,
      description: "",
      config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
    });
  const originalSetting = await platform.env.DB.prepare(
    "SELECT menu_layout,updated_at FROM studio_settings WHERE tenant_id=?",
  )
    .bind("demo")
    .first<{ menu_layout: string | null; updated_at: string }>();
  await platform.env.DB.prepare(
    `INSERT INTO studio_settings(tenant_id,menu_layout,updated_at) VALUES ('demo',NULL,'menu-read-sentinel')
     ON CONFLICT(tenant_id) DO UPDATE SET menu_layout=NULL,updated_at='menu-read-sentinel'`,
  ).run();

  const layoutRead = await json("/studio/menu-layout");
  const catalogRead = await json("/objects");
  expect(catalogRead.menuLayout).toEqual(layoutRead.data);
  expect(catalogRead.menuLayoutRevision).toBe(layoutRead.revision);
  expect(layoutRead.revision).toEqual(expect.any(String));
  expect(
    await platform.env.DB.prepare(
      "SELECT menu_layout,updated_at FROM studio_settings WHERE tenant_id=?",
    )
      .bind("demo")
      .first(),
  ).toEqual({ menu_layout: null, updated_at: "menu-read-sentinel" });

  const baseLayout = layoutRead.data;
  const firstLayout = {
    ...baseLayout,
    blocks: [
      ...baseLayout.blocks,
      {
        kind: "section" as const,
        id: "menu_rev_one",
        label: "First",
        screens: [],
      },
    ],
  };
  const secondLayout = {
    ...baseLayout,
    blocks: [
      ...baseLayout.blocks,
      {
        kind: "section" as const,
        id: "menu_rev_two",
        label: "Second",
        screens: [],
      },
    ],
  };
  const firstSave = await request("/objects/reorder", "PUT", {
    layout: firstLayout,
    expectedRevision: layoutRead.revision,
  });
  expect(firstSave.status).toBe(200);
  const firstReceipt = (await firstSave.json()) as any;
  expect(firstReceipt.revision).toEqual(expect.any(String));
  const staleSave = await request("/objects/reorder", "PUT", {
    layout: secondLayout,
    expectedRevision: layoutRead.revision,
  });
  expect(staleSave.status).toBe(409);
  expect((await json("/studio/menu-layout")).data).toEqual(firstReceipt.data);

  for (const name of names) await json(`/objects/${name}`, "DELETE");
  if (originalSetting)
    await platform.env.DB.prepare(
      "UPDATE studio_settings SET menu_layout=?,updated_at=? WHERE tenant_id=?",
    )
      .bind(originalSetting.menu_layout, originalSetting.updated_at, "demo")
      .run();
  else
    await platform.env.DB.prepare(
      "DELETE FROM studio_settings WHERE tenant_id=?",
    )
      .bind("demo")
      .run();
});

it("rolls back menu layout and order metadata when an order write fails", async () => {
  const firstName = "menu_atomic_a";
  const secondName = "menu_atomic_b";
  for (const name of [firstName, secondName])
    await json("/objects", "POST", {
      name,
      label: name,
      description: "",
      config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
    });
  const beforeLayout = await platform.env.DB.prepare(
    "SELECT menu_layout,updated_at FROM studio_settings WHERE tenant_id=?",
  )
    .bind("demo")
    .first();
  const beforeObject = await platform.env.DB.prepare(
    "SELECT config,version FROM studio_objects WHERE tenant_id=? AND name=?",
  )
    .bind("demo", secondName)
    .first();
  const beforeFirstObject = await platform.env.DB.prepare(
    "SELECT config,version FROM studio_objects WHERE tenant_id=? AND name=?",
  )
    .bind("demo", firstName)
    .first();
  const initial = await json("/studio/menu-layout");
  const layout = {
    version: 1,
    blocks: [
      { kind: "ungrouped" as const, screens: [firstName, secondName] },
      ...initial.data.blocks,
    ],
  };
  await platform.env.DB.prepare(
    `CREATE TRIGGER reject_menu_order BEFORE UPDATE ON studio_objects
     WHEN NEW.name='${secondName}'
     BEGIN SELECT RAISE(ABORT,'menu_order_test_failure'); END`,
  ).run();
  const failed = await request("/objects/reorder", "PUT", {
    layout,
    expectedRevision: initial.revision,
  });
  expect(failed.status).toBeGreaterThanOrEqual(500);
  expect(
    await platform.env.DB.prepare(
      "SELECT menu_layout,updated_at FROM studio_settings WHERE tenant_id=?",
    )
      .bind("demo")
      .first(),
  ).toEqual(beforeLayout);
  expect(
    await platform.env.DB.prepare(
      "SELECT config,version FROM studio_objects WHERE tenant_id=? AND name=?",
    )
      .bind("demo", secondName)
      .first(),
  ).toEqual(beforeObject);
  expect(
    await platform.env.DB.prepare(
      "SELECT config,version FROM studio_objects WHERE tenant_id=? AND name=?",
    )
      .bind("demo", firstName)
      .first(),
  ).toEqual(beforeFirstObject);
  await platform.env.DB.prepare("DROP TRIGGER reject_menu_order").run();
  await json(`/objects/${firstName}`, "DELETE");
  await json(`/objects/${secondName}`, "DELETE");
});

it("reorders screens and deletes empty local screens permanently", async () => {
  const created = (
    await json("/objects", "POST", {
      name: "order_a",
      label: "Orden A",
      description: "",
      config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
    })
  ).data;
  const second = (
    await json("/objects", "POST", {
      name: "order_b",
      label: "Orden B",
      description: "",
      config: makeConfig({ title: { type: "Textbox", label: "Título" } }),
    })
  ).data;
  await json("/objects/reorder", "PUT", { names: [second.name, created.name] });
  const ordered = (await json("/objects")).data;
  const first = ordered.find((item: any) => item.name === second.name);
  const last = ordered.find((item: any) => item.name === created.name);
  expect(first.config.studio.screen.order).toBe(0);
  expect(last.config.studio.screen.order).toBe(1);
  expect(
    ordered.findIndex((item: any) => item.name === second.name),
  ).toBeLessThan(ordered.findIndex((item: any) => item.name === created.name));
  expect((await request(`/objects/${created.name}`, "DELETE")).status).toBe(
    200,
  );
  expect(
    (await json("/objects")).data.some(
      (item: any) => item.name === created.name,
    ),
  ).toBe(false);
  await json(`/objects/${second.name}`, "DELETE");
});

it("deletes local screens with records when deleteRecords is true", async () => {
  const created = (
    await json("/objects", "POST", {
      name: "with_data",
      label: "Con datos",
      description: "",
      config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
    })
  ).data;
  await json(`/records/${created.name}`, "POST", { name: "Registro 1" });
  await json(`/records/${created.name}`, "POST", { name: "Registro 2" });
  const blocked = await request(`/objects/${created.name}`, "DELETE");
  expect(blocked.status).toBe(409);
  const deleted = await request(`/objects/${created.name}`, "DELETE", {
    deleteRecords: true,
  });
  expect(deleted.status).toBe(200);
  expect((await deleted.json()).data.deletedRecords).toBe(2);
  expect(
    (await json("/objects")).data.some(
      (item: any) => item.name === created.name,
    ),
  ).toBe(false);
});

it("rejects a deletion preview issued for a removed screen identity", async () => {
  const name = `delid_${crypto.randomUUID().replaceAll("-", "")}`;
  const config = makeConfig({ name: { type: "Textbox", label: "Name" } });
  await json("/objects", "POST", { name, label: "Identity", config });
  const originalPreview = (await json(`/objects/${name}/deletion-preview`))
    .data;
  const firstDelete = await request(`/objects/${name}`, "DELETE", {
    deletionToken: originalPreview.token,
  });
  expect(firstDelete.status).toBe(200);

  await json("/objects", "POST", { name, label: "Identity", config });
  await platform.env.DB.prepare(
    "UPDATE studio_objects SET created_at=? WHERE tenant_id=? AND name=?",
  )
    .bind("2099-01-01T00:00:00.000Z", "demo", name)
    .run();
  const recreatedPreview = (await json(`/objects/${name}/deletion-preview`))
    .data;
  expect(recreatedPreview.screens).toEqual(originalPreview.screens);
  expect(recreatedPreview.token).not.toBe(originalPreview.token);

  const staleDelete = await request(`/objects/${name}`, "DELETE", {
    deletionToken: originalPreview.token,
  });
  expect(staleDelete.status).toBe(409);
  expect(
    await platform.env.DB.prepare(
      "SELECT created_at FROM studio_objects WHERE tenant_id=? AND name=?",
    )
      .bind("demo", name)
      .first(),
  ).toEqual({ created_at: "2099-01-01T00:00:00.000Z" });
});

it("retries deletion of a removed screen's draft, current file, and revisions", async () => {
  const name = "screen_file_cleanup";
  await json("/objects", "POST", {
    name,
    label: "Screen with attachments",
    config: makeConfig({
      document: { type: "R2Attachment", label: "Document" },
    }),
  });
  const record = (await json(`/records/${name}`, "POST", {})).data;
  const file = new File(
    [readFileSync(new URL("./fixtures/office.docx", import.meta.url))],
    "example.docx",
    { type: OFFICE_FORMATS.docx.mime },
  );
  const postFile = async (path: string, revision?: number) => {
    const form = new FormData();
    form.set("file", file);
    if (revision) form.set("version", String(revision));
    else form.set("field", "document");
    const response = await app.request(
      `http://localhost/api${path}`,
      { method: "POST", body: form },
      platform.env,
    );
    expect(response.status, await response.clone().text()).toBe(201);
    return ((await response.json()) as { data: { id: string } }).data.id;
  };
  const pendingId = await postFile(`/file-drafts/${name}`);
  const savedId = await postFile(`/files/${name}/${record.id}`);
  await postFile(`/file/${savedId}/revisions`, 1);
  const { DB: db, FILES: bucket } = platform.env;
  const storageKeys = await db
    .prepare(
      `SELECT storage_key FROM studio_file_drafts WHERE id=?
       UNION SELECT storage_key FROM studio_files WHERE id=?
       UNION SELECT storage_key FROM studio_file_revisions WHERE file_id=?`,
    )
    .bind(pendingId, savedId, savedId)
    .all<{ storage_key: string }>();
  const keys = storageKeys.results.map(({ storage_key }) => storage_key).sort();
  expect(keys).toHaveLength(3);
  for (const key of keys) expect(await bucket.head(key)).not.toBeNull();
  const otherTenantKey = "other/temporary/due-for-cleanup";
  await bucket.put(otherTenantKey, "Other tenant's attachment");
  await db
    .prepare(
      "INSERT INTO studio_file_deletions (tenant_id,file_id,storage_key) VALUES (?,?,?)",
    )
    .bind("other", "cleanup-control", otherTenantKey)
    .run();

  const failDelete = vi.fn(async (_keys: string[]) => {
    throw new Error("R2 temporarily unavailable");
  });
  const unavailable = new Proxy(bucket, {
    get(target, property, receiver) {
      return property === "delete"
        ? failDelete
        : Reflect.get(target, property, receiver);
    },
  });
  const { data: preview } = await json(`/objects/${name}/deletion-preview`);
  const deleted = await app.request(
    `http://localhost/api/objects/${name}`,
    {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deleteRecords: true,
        deletionToken: preview.token,
      }),
    },
    { ...platform.env, FILES: unavailable },
  );
  expect(deleted.status).toBe(200);
  expect(failDelete).toHaveBeenCalledOnce();
  expect([...failDelete.mock.calls[0][0]].sort()).toEqual(keys);
  expect((await json("/objects")).data).not.toContainEqual(
    expect.objectContaining({ name }),
  );
  expect((await request(`/file/${savedId}/download`)).status).toBe(404);
  expect((await request(`/file/${pendingId}/download`)).status).toBe(404);

  const queued = () =>
    db
      .prepare(
        "SELECT storage_key FROM studio_file_deletions WHERE file_id IN (?,?) ORDER BY storage_key",
      )
      .bind(pendingId, savedId)
      .all<{ storage_key: string }>();
  expect(
    (await queued()).results.map(({ storage_key }) => storage_key),
  ).toEqual(keys);
  for (const key of keys) expect(await bucket.head(key)).not.toBeNull();

  await db
    .prepare(
      "UPDATE studio_file_deletions SET next_attempt_at=0 WHERE file_id IN (?,?)",
    )
    .bind(pendingId, savedId)
    .run();
  await json("/objects", "POST", {
    name,
    label: "Replacement screen",
    config: makeConfig({
      document: { type: "R2Attachment", label: "Document" },
    }),
  });
  const newDraftId = await postFile(`/file-drafts/${name}`);
  expect((await queued()).results).toEqual([]);
  for (const key of keys) expect(await bucket.head(key)).toBeNull();
  expect(await bucket.head(otherTenantKey)).not.toBeNull();
  expect((await request(`/file/${newDraftId}/download`)).status).toBe(200);
});

it("previews and cascades only inbound and transitive screen dependencies", async () => {
  const config = (relation?: string) => {
    const value = makeConfig({ name: { type: "Textbox", label: "Name" } });
    if (relation)
      value.fields.link = {
        type: "Dropdown",
        label: "Link",
        config: { relation },
      } as any;
    return value;
  };
  for (const [name, relation] of [
    ["cascade_parent", undefined],
    ["cascade_root", "cascade_parent"],
    ["cascade_child", "cascade_root"],
    ["cascade_grandchild", "cascade_child"],
    ["cascade_collection_child", undefined],
    ["cascade_unrelated", "cascade_parent"],
  ] as const) {
    await platform.env.DB.prepare(
      "INSERT INTO studio_objects(tenant_id,name,label,config) VALUES (?,?,?,?)",
    )
      .bind("demo", name, name, JSON.stringify(config(relation)))
      .run();
  }
  // A cycle must terminate, and the remote tenant's inbound screen stays outside the graph.
  await platform.env.DB.prepare(
    "UPDATE studio_objects SET config=? WHERE tenant_id=? AND name=?",
  )
    .bind(JSON.stringify(config("cascade_child")), "demo", "cascade_root")
    .run();
  await platform.env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,config) VALUES (?,?,?,?)",
  )
    .bind(
      "other",
      "cascade_other_tenant",
      "Other",
      JSON.stringify(config("cascade_root")),
    )
    .run();
  await platform.env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS studio_collection_relations (tenant_id TEXT NOT NULL,id TEXT NOT NULL,source_object TEXT NOT NULL,target_object TEXT NOT NULL,source_label TEXT NOT NULL,target_label TEXT NOT NULL,cardinality TEXT NOT NULL,source_field TEXT NOT NULL DEFAULT 'id',target_field TEXT NOT NULL DEFAULT 'id',storage TEXT NOT NULL DEFAULT 'local',version INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(tenant_id,id))",
  ).run();
  await platform.env.DB.prepare(
    "INSERT INTO studio_collection_relations(tenant_id,id,source_object,target_object,source_label,target_label,cardinality) VALUES (?,?,?,?,?,?,?)",
  )
    .bind(
      "demo",
      "cascade-collection-relation",
      "cascade_collection_child",
      "cascade_root",
      "Cascade collection child",
      "Cascade root",
      "many-to-many",
    )
    .run();
  for (const [name, id, deletedAt] of [
    ["cascade_root", "cascade-root-record", null],
    ["cascade_child", "cascade-child-record", null],
    ["cascade_grandchild", "cascade-grandchild-record", "2026-01-01T00:00:00Z"],
    ["cascade_collection_child", "cascade-collection-record", null],
    ["cascade_parent", "cascade-parent-record", null],
    ["cascade_unrelated", "cascade-unrelated-record", null],
  ] as const)
    await platform.env.DB.prepare(
      "INSERT INTO studio_records(id,tenant_id,object_name,data,deleted_at) VALUES (?,?,?,?,?)",
    )
      .bind(id, "demo", name, JSON.stringify({ name: id }), deletedAt)
      .run();

  const preview = (await json("/objects/cascade_root/deletion-preview")).data;
  expect(preview.screens.map((screen: any) => screen.name)).toEqual([
    "cascade_child",
    "cascade_collection_child",
    "cascade_grandchild",
    "cascade_root",
  ]);
  expect(preview.totalRecords).toBe(4);
  expect(
    preview.screens.find((screen: any) => screen.name === "cascade_grandchild")
      .recordCount,
  ).toBe(1);
  const result = await request("/objects/cascade_root", "DELETE", {
    deleteRecords: true,
    deleteRelated: true,
    deletionToken: preview.token,
  });
  expect(result.status).toBe(200);
  expect((await result.json()).data).toMatchObject({
    name: "cascade_root",
    deleted: true,
    deletedRecords: 4,
    deletedObjects: [
      "cascade_child",
      "cascade_collection_child",
      "cascade_grandchild",
      "cascade_root",
    ],
  });
  const remaining = await platform.env.DB.prepare(
    "SELECT name FROM studio_objects WHERE tenant_id=? AND name LIKE 'cascade_%' ORDER BY name",
  )
    .bind("demo")
    .all<any>();
  expect(remaining.results.map((row: any) => row.name)).toEqual([
    "cascade_parent",
    "cascade_unrelated",
  ]);
  expect(
    await platform.env.DB.prepare(
      "SELECT count(*) AS total FROM studio_records WHERE tenant_id=? AND object_name LIKE 'cascade_%'",
    )
      .bind("demo")
      .first<any>(),
  ).toMatchObject({ total: 2 });
  expect(
    await platform.env.DB.prepare(
      "SELECT count(*) AS total FROM studio_objects WHERE tenant_id=? AND name=?",
    )
      .bind("other", "cascade_other_tenant")
      .first<any>(),
  ).toMatchObject({ total: 1 });
});

it("rejects stale cascades and reports protected dependents in the preview", async () => {
  const local = makeConfig({ name: { type: "Textbox", label: "Name" } });
  const dependent = makeConfig({
    name: { type: "Textbox", label: "Name" },
    ref: { type: "Dropdown", label: "Ref", config: { relation: "stale_root" } },
  });
  await platform.env.DB.batch([
    platform.env.DB.prepare(
      "INSERT INTO studio_objects(tenant_id,name,label,config) VALUES (?,?,?,?)",
    ).bind("demo", "stale_root", "Root", JSON.stringify(local)),
    platform.env.DB.prepare(
      "INSERT INTO studio_objects(tenant_id,name,label,config) VALUES (?,?,?,?)",
    ).bind(
      "demo",
      "stale_remote",
      "Remote",
      JSON.stringify({ ...dependent, studio: { collection: "remote-source" } }),
    ),
  ]);
  const blockedPreview = (await json("/objects/stale_root/deletion-preview"))
    .data;
  expect(
    blockedPreview.screens.find((screen: any) => screen.name === "stale_remote")
      .blockedReason,
  ).toMatch(/Desvincula la colección/);
  const blocked = await request("/objects/stale_root", "DELETE", {
    deleteRecords: true,
    deleteRelated: true,
    deletionToken: blockedPreview.token,
  });
  expect(blocked.status).toBe(409);
  expect(
    await platform.env.DB.prepare(
      "SELECT count(*) AS total FROM studio_objects WHERE tenant_id='demo' AND name='stale_root'",
    ).first<any>(),
  ).toMatchObject({ total: 1 });

  await platform.env.DB.prepare(
    "DELETE FROM studio_objects WHERE tenant_id=? AND name=?",
  )
    .bind("demo", "stale_remote")
    .run();
  await platform.env.DB.prepare(
    "INSERT INTO studio_records(id,tenant_id,object_name,data) VALUES (?,?,?,?)",
  )
    .bind(
      "stale-record",
      "demo",
      "stale_root",
      JSON.stringify({ name: "before" }),
    )
    .run();
  const preview = (await json("/objects/stale_root/deletion-preview")).data;
  await platform.env.DB.prepare(
    "UPDATE studio_records SET data=?,version=version+1 WHERE tenant_id=? AND object_name=?",
  )
    .bind(JSON.stringify({ name: "updated in place" }), "demo", "stale_root")
    .run();
  const stale = await request("/objects/stale_root", "DELETE", {
    deleteRecords: true,
    deleteRelated: true,
    deletionToken: preview.token,
  });
  expect(stale.status).toBe(409);
});

it("rolls back every object when a cascade mutation fails", async () => {
  const root = makeConfig({ name: { type: "Textbox", label: "Name" } });
  const child = makeConfig({
    name: { type: "Textbox", label: "Name" },
    ref: {
      type: "Dropdown",
      label: "Ref",
      config: { relation: "rollback_root" },
    },
  });
  await platform.env.DB.batch([
    platform.env.DB.prepare(
      "INSERT INTO studio_objects(tenant_id,name,label,config) VALUES (?,?,?,?)",
    ).bind("demo", "rollback_root", "Root", JSON.stringify(root)),
    platform.env.DB.prepare(
      "INSERT INTO studio_objects(tenant_id,name,label,config) VALUES (?,?,?,?)",
    ).bind("demo", "rollback_child", "Child", JSON.stringify(child)),
    platform.env.DB.prepare(
      "CREATE TRIGGER reject_cascade_delete BEFORE DELETE ON studio_objects WHEN OLD.name='rollback_child' BEGIN SELECT RAISE(ABORT,'cascade_test_failure'); END",
    ),
  ]);
  const preview = (await json("/objects/rollback_root/deletion-preview")).data;
  const failed = await request("/objects/rollback_root", "DELETE", {
    deleteRecords: true,
    deleteRelated: true,
    deletionToken: preview.token,
  });
  expect(failed.status).toBeGreaterThanOrEqual(500);
  expect(
    await platform.env.DB.prepare(
      "SELECT count(*) AS total FROM studio_objects WHERE tenant_id='demo' AND name IN ('rollback_root','rollback_child')",
    ).first<any>(),
  ).toMatchObject({ total: 2 });
  await platform.env.DB.prepare("DROP TRIGGER reject_cascade_delete").run();
});

it("reads native counts and pages in one D1 batch with matching filters and pagination", async () => {
  await json("/objects", "POST", {
    name: "page_batch",
    label: "Page batch",
    config: makeConfig({
      name: { type: "Textbox", label: "Name" },
      amount: { type: "Number", label: "Amount" },
    }),
  });
  const records = [];
  for (const amount of [5, 10, 20, 99])
    records.push(
      (
        await json("/records/page_batch", "POST", {
          name: `Item ${amount}`,
          amount,
        })
      ).data,
    );
  await json(`/records/page_batch/${records[3].id}?version=1`, "DELETE");
  const db = platform.env.DB;
  const batch = vi.fn((statements: D1PreparedStatement[]) =>
    db.batch(statements),
  );
  const wrapped = new Proxy(db, {
    get(target, property) {
      if (property === "batch") return batch;
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const list = async (query: string) => {
    const response = await app.request(
      `http://localhost/api/records/page_batch?${query}`,
      {},
      { ...platform.env, DB: wrapped },
    );
    expect(response.status).toBe(200);
    return response.json() as Promise<{
      data: { id: string; amount: number }[];
      total: number;
      page: number;
      perPage: number;
    }>;
  };
  const second = await list("sort=amount&order=ASC&page=2&perPage=2");
  expect(second).toMatchObject({
    total: 3,
    page: 2,
    perPage: 2,
    data: [{ id: records[2].id, amount: 20 }],
  });
  expect(await list("sort=amount&order=ASC&page=8&perPage=2")).toMatchObject({
    total: 3,
    data: [],
  });
  expect(await list("trash=true&perPage=1")).toMatchObject({
    total: 1,
    data: [{ id: records[3].id }],
  });
  expect(await list("q=Item%2010&perPage=1")).toMatchObject({
    total: 1,
    data: [{ id: records[1].id }],
  });
  // Every cold page still batches its exact count and rows atomically;
  // revisioned cache admission has its own bounded write batch.
  expect(
    batch.mock.calls.filter(([statements]) => statements.length === 2),
  ).toHaveLength(4);
  const callsBeforeWarmRead = batch.mock.calls.length;
  expect(await list("sort=amount&order=ASC&page=2&perPage=2")).toEqual(second);
  expect(batch).toHaveBeenCalledTimes(callsBeforeWarmRead);
});

it("returns up to 200 tenant audit events in stable date order", async () => {
  const domainApp = createStudioApp("domain:platform");
  for (let start = 0; start < 201; start += 100) {
    await platform.env.DB.batch(
      Array.from({ length: Math.min(100, 201 - start) }, (_, offset) => {
        const id = `audit-fixture-${String(start + offset).padStart(3, "0")}`;
        return platform.env.DB.prepare(
          "INSERT INTO studio_audit(id,tenant_id,action,object_name,detail,created_at) VALUES (?,'domain:platform','object.updated','audit_fixture','{}','2026-09-24T12:00:00.000Z')",
        ).bind(id);
      }),
    );
  }
  const response = await domainApp.request(
    "http://localhost/api/audit?object=audit_fixture",
    {},
    platform.env,
  );
  expect(response.status).toBe(200);
  const history = ((await response.json()) as any).data;
  expect(history).toHaveLength(200);
  expect(history[0].id).toBe("audit-fixture-200");
  expect(history.at(-1).id).toBe("audit-fixture-001");

  await platform.env.DB.batch(
    Array.from({ length: 101 }, (_, i) =>
      platform.env.DB.prepare(
        "INSERT INTO studio_audit(id,tenant_id,action,object_name,detail,created_at) VALUES (?,'demo','object.updated','agency_audit_fixture','{}','2026-09-24T12:00:00.000Z')",
      ).bind(`agency-audit-fixture-${i}`),
    ),
  );
  expect((await json("/audit?object=agency_audit_fixture")).data).toHaveLength(
    101,
  );
});

it("only snapshots missing schema versions for the bootstrapped tenant", async () => {
  const tenant = "tenant:bootstrap-performance";
  const other = "tenant:bootstrap-control";
  const studio = createStudioApp(tenant);
  const db = platform.env.DB;
  for (const scope of [tenant, other]) {
    await db
      .prepare(
        "INSERT INTO studio_objects(tenant_id,name,label,config,version) VALUES (?,'probe','Probe','{}',2)",
      )
      .bind(scope)
      .run();
  }
  await db
    .prepare(
      "INSERT INTO studio_schema_versions(tenant_id,object_name,version,definition) VALUES (?,'probe',1,'{}'), (?,'probe',2,'{}')",
    )
    .bind(tenant, other)
    .run();
  const bootstrap = () =>
    studio.request(
      "http://localhost/api/bootstrap",
      { method: "POST" },
      platform.env,
    );
  const first = await bootstrap();
  expect(first.status).toBe(200);
  expect(first.headers.get("X-Savia-Bootstrap-Replica")).toBe("unchanged");
  await db
    .prepare(
      "UPDATE studio_objects SET label='Changed' WHERE tenant_id=? AND name='probe'",
    )
    .bind(tenant)
    .run();
  expect((await bootstrap()).status).toBe(200);
  const { results } = await db
    .prepare(
      "SELECT version,definition FROM studio_schema_versions WHERE tenant_id=? AND object_name='probe' ORDER BY version",
    )
    .bind(tenant)
    .all<{ version: number; definition: string }>();
  expect(results.map((r) => r.version)).toEqual([1, 2]);
  expect(JSON.parse(results[1].definition).label).toBe("Probe");
  expect(
    await db
      .prepare(
        "SELECT definition FROM studio_schema_versions WHERE tenant_id=? AND object_name='probe' AND version=2",
      )
      .bind(other)
      .first("definition"),
  ).toBe("{}");
});
