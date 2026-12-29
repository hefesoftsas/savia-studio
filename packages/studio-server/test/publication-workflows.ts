import { expect } from "vitest";
import { inheritDialect } from "@savia/db/dialect";
import { makeConfig } from "@savia/studio-shared/metadata";
import { CollectionEventOutbox } from "../src/collection-event-outbox";
import { createStudioApp } from "../src/index";
import { WorkflowRepository } from "../src/workflows/repository";

// Keep the same end-to-end contract for standalone Studio, hosted D1 and PostgreSQL.
export async function checkPublicationWorkflows(
  db: D1Database,
  withFlows: boolean,
) {
  const workspace = "tenant:914";
  const owner = "designer";
  const collection = "migration_projects";
  let canView = true;
  const app = createStudioApp(workspace, {
    principalId: owner,
    authorizeWorkflow: async (scope) =>
      canView &&
      scope.workspace === workspace &&
      scope.principalId === owner &&
      scope.action === "view",
  });
  const request = async (
    path: string,
    method = "GET",
    body?: unknown,
    database = db,
    expected = 200,
  ) => {
    const response = await app.request(
      "http://localhost/api" + path,
      {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      { DB: database },
    );
    const result = (await response.json()) as any;
    expect(response.status, JSON.stringify(result)).toBe(expected);
    return result.data;
  };
  const schema = "/objects/" + collection;
  const records = "/records/" + collection;
  const object = await request(
    "/objects",
    "POST",
    {
      name: collection,
      label: "Projects",
      config: makeConfig({
        title: { type: "Textbox", label: "Title" },
      }),
    },
    db,
    201,
  );
  const row = await request(records, "POST", { title: "Alpha" }, db, 201);
  await request(records, "POST", { title: "Beta" }, db, 201);

  const repository = new WorkflowRepository(db, workspace);
  const add = async (
    name: string,
    type: string,
    changedFields: string[] = [],
  ) => {
    const draft = await repository.create(
      {
        name,
        definition: {
          trigger: { type, collection, changedFields },
          nodes: [
            {
              id: "observe",
              type: "transform",
              values: { result: "private step" },
            },
          ],
        },
      },
      owner,
    );
    await repository.publish(draft.id, draft.revision, owner);
    return draft.id;
  };
  await add("All edits", "updated");
  await add("Title edits", "created_or_updated", ["title"]);
  await repository.setEnabled(await add("Disabled", "updated"), false);
  const events = async () => {
    const count = async (sql: string) =>
      Number(await db.prepare(sql).bind(workspace, collection).first("n"));
    return {
      native: await count(
        "SELECT count(*) AS n FROM workflow_events WHERE workspace_id=? AND collection=? AND kind='updated'",
      ),
      queued: await count(
        "SELECT count(*) AS n FROM workflow_executions e JOIN workflow_events v ON e.workspace_id=v.workspace_id AND e.event_key='event:'||v.id WHERE e.workspace_id=? AND v.collection=? AND v.kind='updated'",
      ),
      flows: withFlows
        ? await count(
            "SELECT count(*) AS n FROM savia_flows_collection_event_outbox WHERE tenant_id=? AND collection_name=? AND operation='updated'",
          )
        : 0,
    };
  };
  const zero = { native: 0, queued: 0, flows: 0 };
  expect(await events()).toEqual(zero);
  const migration = { rename: { title: "summary" } };
  const next = {
    ...object,
    config: makeConfig({ summary: { type: "Textbox", label: "Summary" } }),
  };
  const preview = () =>
    request(schema + "/preview", "POST", { object: next, migration });
  const impact = await preview();
  expect(impact).toMatchObject({
    valid: true,
    changed: 2,
    syncRecords: 2,
    changedFields: ["summary", "title"],
    nativeWorkflows: {
      total: 2,
      items: [
        { name: "All edits", watchedFields: [], removedFields: [] },
        {
          name: "Title edits",
          watchedFields: ["title"],
          removedFields: ["title"],
        },
      ],
    },
  });
  expect(JSON.stringify(impact)).not.toMatch(
    /private step|Disabled|Alpha|Beta/,
  );
  canView = false;
  expect(await preview()).not.toHaveProperty("nativeWorkflows");
  canView = true;

  // Force the real transaction to fail after the record rewrite and schema
  // update. Neither the archive nor either event pipeline may survive.
  let failureInjected = false;
  const rollback = {
    prepare: db.prepare.bind(db),
    batch: (statements: D1PreparedStatement[]) => {
      failureInjected = true;
      return db.batch([
        ...statements,
        db.prepare(
          "INSERT INTO studio_write_guards(id,valid) VALUES ('abort_publication',0)",
        ),
      ]);
    },
  } as D1Database;
  inheritDialect(db, rollback);
  await request(schema, "PUT", { ...next, migration }, rollback, 409);
  expect(failureInjected).toBe(true);
  expect(await events()).toEqual(zero);
  expect(await request(records + "/" + row.id)).toMatchObject({
    title: "Alpha",
    _version: 1,
  });
  expect(
    await db
      .prepare(
        "SELECT record_id FROM studio_schema_data WHERE tenant_id=? AND object_name=?",
      )
      .bind(workspace, collection)
      .first(),
  ).toBeNull();

  const published = await request(schema, "PUT", { ...next, migration });
  expect(await events()).toEqual(zero);
  expect(await request(records + "/" + row.id)).toMatchObject({
    summary: "Alpha",
    _version: 2,
  });
  await request(records + "/" + row.id, "PATCH", {
    _version: 2,
    summary: "Ordinary",
  });
  const edited = { native: 1, queued: 1, flows: withFlows ? 1 : 0 };
  expect(await events()).toEqual(edited);
  await request(schema + "/restore", "POST", {
    version: published.version,
    targetVersion: 1,
  });
  expect(await request(records + "/" + row.id)).toMatchObject({
    title: "Alpha",
    _version: 4,
  });
  expect(await events()).toEqual(edited);

  // The previously watched field is active again. An ordinary edit must
  // match both the wildcard and the field-specific workflow.
  await request(records + "/" + row.id, "PATCH", {
    _version: 4,
    title: "Restored edit",
  });
  expect(await events()).toEqual({
    native: 2,
    queued: 3,
    flows: withFlows ? 2 : 0,
  });
  await request(records, "POST", { title: "Created later" }, db, 201);
  expect(
    await db
      .prepare(
        "SELECT count(*) AS n FROM workflow_events WHERE workspace_id=? AND collection=? AND kind='created'",
      )
      .bind(workspace, collection)
      .first("n"),
  ).toBe(1);

  if (withFlows) {
    // The two ordinary edits share a timestamp. A cursor must still return
    // each failure once and never include raw error messages.
    await db
      .prepare(
        "UPDATE savia_flows_collection_event_outbox SET status='failed',created_at=100,last_error='private detail' WHERE tenant_id=? AND operation='updated'",
      )
      .bind(workspace)
      .run();
    const outbox = new CollectionEventOutbox(db);
    const first = await outbox.diagnose(workspace, { limit: 1, now: 250 });
    expect(first).toMatchObject({
      failed: 2,
      pending: 3,
      oldestFailedAgeMs: 150,
      failures: [{ operation: "updated", cause: { category: "unknown" } }],
    });
    expect(first.nextCursor).toBeTruthy();
    expect(JSON.stringify(first)).not.toContain("private detail");
    const second = await outbox.diagnose(workspace, {
      cursor: first.nextCursor!,
      limit: 1,
      now: 250,
    });
    expect(second.failures).toHaveLength(1);
    expect(second.failures[0].id).not.toBe(first.failures[0].id);
    expect(second.nextCursor).toBeNull();
    expect(await outbox.diagnose("tenant:915")).toMatchObject({
      failed: 0,
      pending: 0,
      failures: [],
    });
  }
}
