import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { makeConfig } from "@savia/studio-shared/metadata";
import { createStudioApp } from "../src/index";
import { migrationStatements } from "./migration-statements";
import { checkPublicationWorkflows } from "./publication-workflows";

const tenant = "publisher";
const app = createStudioApp(tenant, { principalId: "designer" });
let platform: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;
beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  for (const file of readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort())
    for (const sql of migrationStatements(
      readFileSync("migrations/" + file, "utf8"),
    ))
      await platform.env.DB.prepare(sql).run();
});
afterAll(async () => platform?.dispose());

async function request(
  path: string,
  method = "GET",
  body?: unknown,
  status = 200,
  db = platform.env.DB,
) {
  const response = await app.request(
    "http://localhost/api" + path,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    { ...platform.env, DB: db },
  );
  const result = (await response.json()) as any;
  expect(response.status, JSON.stringify(result)).toBe(status);
  return result.data;
}
const create = (name: string) =>
  request(
    "/objects",
    "POST",
    {
      name,
      label: "Projects",
      config: makeConfig({
        title: { type: "Textbox", label: "Title", config: { unique: true } },
        stage: {
          type: "Dropdown",
          label: "Stage",
          options: [
            { value: "open", label: "Open" },
            { value: "done", label: "Done" },
          ],
        },
      }),
    },
    201,
  );

it("publishes the designer's presentation changes without reading or rewriting records", async () => {
  const name = "presentation";
  const object = await create(name);
  const row = await request(
    "/records/" + name,
    "POST",
    { title: "Alpha", stage: "open" },
    201,
  );
  const db = platform.env.DB;
  const snapshot = () =>
    db
      .prepare(
        `SELECT data,version,updated_at,
    (SELECT max(sequence) FROM crm_sync_changes WHERE tenant_id=? AND object_name=?) AS cursor,
    (SELECT revision FROM studio_record_counts WHERE tenant_id=? AND object_name=?) AS revision,
    (SELECT count(*) FROM studio_schema_data WHERE tenant_id=? AND object_name=?) AS archived
    FROM studio_records WHERE tenant_id=? AND id=?`,
      )
      .bind(tenant, name, tenant, name, tenant, name, tenant, row.id)
      .first();
  const before = await snapshot();
  const draft = structuredClone(object);
  draft.label = "Project list";
  draft.description = "A new description";
  draft.config.fields.title.label = "Project title";
  draft.config.fields.title.labels = { es: "Título" };
  draft.config.fields.title.config.width = 2;
  draft.config.fields.stage.options[0].label = "In progress";
  draft.config.fieldOrder.reverse();
  draft.config.settings = {};
  draft.config.studio = {
    columns: 2,
    sections: [],
    screen: { createMode: "drawer" },
  };
  const sql: string[] = [];
  const measured = {
    prepare(query: string) {
      sql.push(query);
      return db.prepare(query);
    },
    batch: (statements: D1PreparedStatement[]) => db.batch(statements),
  } as D1Database;
  const preview = await request(
    "/objects/" + name + "/preview",
    "POST",
    { object: draft },
    200,
    measured,
  );
  const saved = await request("/objects/" + name, "PUT", draft, 200, measured);
  expect(await snapshot()).toEqual(before);
  expect(
    sql.filter((q) =>
      /\b(studio_records|studio_unique_values|studio_schema_data)\b/i.test(q),
    ),
  ).toEqual([]);
  expect(preview).toMatchObject({
    valid: true,
    presentationOnly: true,
    syncRecords: 0,
    changedFields: [],
    total: 1,
    changed: 0,
    errors: [],
  });
  expect(saved).toMatchObject({
    version: 2,
    created_at: object.created_at,
    label: draft.label,
  });
  expect(
    (await request("/objects/" + name + "/versions")).map(
      (v: any) => v.version,
    ),
  ).toEqual([2, 1]);
  expect(
    await db
      .prepare(
        "SELECT count(*) FROM studio_audit WHERE tenant_id=? AND object_name=? AND action='object.updated'",
      )
      .bind(tenant, name)
      .first("count(*)"),
  ).toBe(1);
  await request("/objects/" + name, "PUT", draft, 409);
  await request("/records/" + name, "POST", { title: "alpha" }, 409);
  const pending = {
    action: "update",
    id: row.id,
    baseVersion: 1,
    data: { title: "Edited offline", stage: "open" },
  };
  await request("/local-sync/push/" + name, "POST", {
    ...pending,
    mutationId: "before-label-change",
  });
  await request(
    "/local-sync/push/" + name,
    "POST",
    { ...pending, mutationId: "stale-after-real-edit" },
    409,
  );
  expect(await request("/records/" + name + "/" + row.id)).toMatchObject({
    title: "Edited offline",
    _version: 2,
  });
});

it("restores missing values across presentation versions, preserving more recent edits", async () => {
  const name = "presentation_restore";
  const object = await create(name);
  const row = await request(
    "/records/" + name,
    "POST",
    { title: "Alpha", stage: "open" },
    201,
  );
  const path = "/objects/" + name;
  const second = await request(path, "PUT", { ...object, label: "Second" });
  const third = await request(path, "PUT", { ...second, label: "Third" });
  const recordPath = "/records/" + name + "/" + row.id;
  await request("/local-sync/push/" + name, "POST", {
    action: "update",
    mutationId: "before-removal",
    id: row.id,
    baseVersion: 1,
    data: { title: "Beta", stage: "done" },
  });
  const reduced = await request(path, "PUT", {
    ...third,
    config: makeConfig({ title: third.config.fields.title }),
    migration: { drop: ["stage"] },
  });
  expect(await request(recordPath)).not.toHaveProperty("stage");
  await request("/local-sync/push/" + name, "POST", {
    action: "update",
    mutationId: "after-removal",
    id: row.id,
    baseVersion: 3,
    data: { title: "Gamma" },
  });
  const restored = await request(path + "/restore", "POST", {
    version: reduced.version,
    targetVersion: 1,
  });
  expect(restored).toMatchObject({ label: "Projects", version: 5 });
  expect(await request(recordPath)).toMatchObject({
    title: "Gamma",
    stage: "done",
    _version: 5,
  });
  await request(path + "/restore", "POST", { version: 5, targetVersion: 2 });
  expect(await request(recordPath)).toMatchObject({
    title: "Gamma",
    stage: "done",
    _version: 5,
  });
});

it("validates data rules, explicit migrations and unknown settings even when the projected change count is zero", async () => {
  const name = "publication_validation";
  const object = await create(name);
  await request(
    "/records/" + name,
    "POST",
    { title: "Alpha", stage: "open" },
    201,
  );
  const path = "/objects/" + name;
  const preview = (object: unknown, migration?: unknown) =>
    request(path + "/preview", "POST", { object, migration });
  const invalid = structuredClone(object);
  invalid.config.fields.stage.options[0].value = "different";
  expect(await preview(invalid)).toMatchObject({
    valid: false,
    presentationOnly: false,
  });
  await request(path, "PUT", { ...invalid, presentationOnly: true }, 409);
  const required = structuredClone(object);
  required.config.fields.title.required = true;
  expect(await preview(required)).toMatchObject({
    valid: true,
    presentationOnly: false,
    changed: 0,
  });
  expect(await preview(object, { coerce: ["title"] })).toMatchObject({
    valid: true,
    presentationOnly: false,
  });
  const extended = structuredClone(object);
  extended.config.fields.title.config.customRule = "strict";
  expect(await preview(extended)).toMatchObject({ presentationOnly: false });
  const saved = await request(path, "PUT", required);
  expect(saved.version).toBe(2);
  expect(
    await platform.env.DB.prepare(
      "SELECT count(*) AS n FROM studio_schema_data WHERE tenant_id=? AND object_name=? AND version=1",
    )
      .bind(tenant, name)
      .first("n"),
  ).toBe(1);
});

it("checks required fields when a section's visibility or membership changes", async () => {
  const name = "publication_sections";
  const config = {
    ...makeConfig({
      visible: { type: "Toggle", label: "Visible" },
      note: {
        type: "Textbox",
        label: "Note",
        required: true,
        config: { section: "details" },
      },
    }),
    studio: {
      sections: [
        {
          id: "details",
          label: "Details",
          visibleWhen: { field: "visible", op: "eq", value: true },
        },
      ],
    },
  };
  const object = await request(
    "/objects",
    "POST",
    { name, label: "Sections", config },
    201,
  );
  await request("/records/" + name, "POST", { visible: false }, 201);
  const preview = () =>
    request("/objects/" + name + "/preview", "POST", { object });
  object.config.studio.sections[0].label = "More details";
  expect(await preview()).toMatchObject({
    presentationOnly: true,
    valid: true,
  });
  delete object.config.fields.note.config.section;
  expect(await preview()).toMatchObject({
    presentationOnly: false,
    valid: false,
  });
  object.config.fields.note.config.section = "details";
  delete object.config.studio.sections[0].visibleWhen;
  expect(await preview()).toMatchObject({
    presentationOnly: false,
    valid: false,
  });
});

it("finds the original values across an intervening screen update and does not borrow a later snapshot", async () => {
  const name = "presentation_boundary";
  const object = await create(name);
  const row = await request(
    "/records/" + name,
    "POST",
    { title: "Alpha", stage: "open" },
    201,
  );
  const path = "/objects/" + name;
  await request(path, "PUT", { ...object, label: "New label" });
  const screen = await request(path + "/screen", "PATCH", {
    version: 2,
    order: 3,
  });
  const drop = (definition: any) =>
    request(path, "PUT", {
      ...definition,
      config: makeConfig({ title: definition.config.fields.title }),
      migration: { drop: ["stage"] },
    });
  await drop(screen);
  const firstRestore = await request(path + "/restore", "POST", {
    version: 4,
    targetVersion: 1,
  });
  const rowPath = "/records/" + name + "/" + row.id;
  expect(await request(rowPath)).toMatchObject({ stage: "open" });
  await request(rowPath, "PATCH", { _version: 3, stage: "done" });
  await drop(firstRestore);
  await request(path + "/restore", "POST", { version: 6, targetVersion: 1 });
  expect(await request(rowPath)).toMatchObject({ stage: "open" });
});

it("does not cross a migration made while the collection was empty", async () => {
  const name = "empty_history";
  const path = "/objects/" + name;
  const first = await create(name);
  const relabeled = await request(path, "PUT", { ...first, label: "Renamed" });
  const required = structuredClone(relabeled);
  required.config.fields.title.required = true;
  const third = await request(path, "PUT", required);
  const row = await request(
    "/records/" + name,
    "POST",
    { title: "New", stage: "done" },
    201,
  );
  await request(path, "PUT", {
    ...third,
    config: makeConfig({ title: third.config.fields.title }),
    migration: { drop: ["stage"] },
  });
  await request(path + "/restore", "POST", { version: 4, targetVersion: 1 });
  expect(await request("/records/" + name + "/" + row.id)).toMatchObject({
    title: "New",
    stage: null,
  });
});

it("preserves a record edited concurrently with a visual publication", async () => {
  const name = "publication_race";
  const object = await create(name);
  const row = await request(
    "/records/" + name,
    "POST",
    { title: "Original", stage: "open" },
    201,
  );
  const db = platform.env.DB;
  const recordPath = "/records/" + name + "/" + row.id;
  const racing = {
    prepare: db.prepare.bind(db),
    batch: async (statements: D1PreparedStatement[]) => {
      await request(recordPath, "PATCH", { _version: 1, title: "Concurrent" });
      return db.batch(statements);
    },
  } as D1Database;
  await request(
    "/objects/" + name,
    "PUT",
    { ...object, label: "New heading" },
    200,
    racing,
  );
  expect(await request(recordPath)).toMatchObject({
    title: "Concurrent",
    stage: "open",
    _version: 2,
  });
});

it("keeps standalone workflow triggers quiet during publication, rollback and restore", async () => {
  await checkPublicationWorkflows(platform.env.DB, false);
});
