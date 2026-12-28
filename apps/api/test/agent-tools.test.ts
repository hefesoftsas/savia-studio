import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { NotificationRepository } from "@savia/studio-server/notifications/repository";
import { makeConfig } from "@savia/studio-shared/metadata";
import { find, headers, path, run } from "./agent-fixture";
import {
  requiredOAuthScope,
  SAVIA_READ_SCOPE,
  SAVIA_WRITE_SCOPE,
} from "../src/auth/oauth-resource";
import { base, fixture } from "./tenant-mcp-fixture";
import { personalTools } from "../src/tenant-mcp/personal-tools";

it("identifies only the signed-in person on the account screen", async () => {
  const app = fixture("viewer", false, 9472).app;
  const page = await find(app, "?screen=account");
  expect(page.operations).toEqual([
    expect.objectContaining({
      name: "savia_read_my_profile",
      screen: "account",
      write: false,
    }),
  ]);
  const name = page.operations[0].name;
  const read = await run(app, "read", name);
  expect(read.status).toBe(200);
  expect(await read.json()).toEqual({
    data: { principalId: "viewer", displayName: null },
  });
  expect((await run(app, "read", name, { principalId: "admin" })).status).toBe(
    422,
  );
  const [operation] = personalTools(9471, false, "account");
  expect(
    operation.project?.({
      data: {
        id: "viewer",
        attributes: {
          displayName: "A person",
          email: "private@example.test",
          globalRoles: ["platform_admin"],
        },
        relationships: { memberships: [{ tenantId: 9472 }] },
      },
    }),
  ).toEqual({ principalId: "viewer", displayName: "A person" });
});

it("offers paged discovery to a member, pins employee reads, and respects host and account boundaries", async () => {
  const { app } = fixture("viewer");
  const first = await find(app, "?limit=1");
  expect(first.tenantId).toBe(9471);
  expect(first.total).toBeGreaterThan(1);
  expect(first.nextOffset).toBe(1);
  expect(first.operations).toHaveLength(1);
  const next = await find(app, "?limit=1&offset=1");
  expect(next.operations[0].name).not.toBe(first.operations[0].name);
  const name = "savia_list_tenant_employees";
  const catalog = await find(app, "?name=" + name);
  expect(catalog).toMatchObject({
    total: 1,
    nextOffset: null,
    operations: [{ name, write: false }],
  });
  expect(JSON.stringify(catalog)).not.toContain("Private prompt");
  const profiles = await run(app, "read", name);
  expect(profiles.status).toBe(200);
  const data = await profiles.text();
  expect(data).toContain("Agent 9471");
  expect(data).not.toContain("Agent 9472");
  expect(data).not.toContain("Private prompt");
  expect((await find(app, "?effect=write")).total).toBe(0);
  expect((await run(app, "write", name)).status).toBe(403);
  expect((await run(app, "read", name, { tenantId: 9472 })).status).toBe(422);
  expect((await fixture("other").app.request(path, { headers })).status).toBe(
    403,
  );
  expect(
    (
      await fixture("admin", true, 9472).app.request(path, {
        headers: { ...headers, "x-savia-tenant-slug": "workspace-9472" },
      })
    ).status,
  ).toBe(403);
  expect((await app.request(path)).status).toBe(403);
  expect((await app.request(path + "?limit=26", { headers })).status).toBe(400);
  expect(
    (await app.request(path + "?url=https://elsewhere.test", { headers }))
      .status,
  ).toBe(400);
  expect((await run(app, "read", "../pages")).status).toBe(400);
});

it("uses separate read/write scopes, rejects substituted routes, and executes validated collection operations", async () => {
  const { app } = fixture("admin", true);
  await env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES ('tenant:9471','tickets','Tíckets','Tickets',?)",
  )
    .bind(
      JSON.stringify(
        makeConfig({
          title: { type: "Textbox", label: "Title", required: true },
        }),
      ),
    )
    .run();
  const catalog = await find(app, "?q=TICKETS&limit=25");
  const focused = await find(app, "?collection=tickets&limit=25");
  expect(focused.total).toBeGreaterThan(8);
  expect(focused.operations.every((op) => op.collection === "tickets")).toBe(
    true,
  );
  expect((await find(app, "?collection=unknown")).total).toBe(0);
  const name = (op: string) =>
    catalog.operations.find((tool) =>
      new RegExp("^savia_tickets_" + op + "_[a-f0-9]{12}$").test(tool.name),
    )!.name;
  const create = name("create"),
    list = name("list"),
    read = name("read");
  expect(
    catalog.operations.find((tool) => tool.name === create)?.inputSchema,
  ).toMatchObject({
    properties: { body: { properties: { title: { type: "string" } } } },
  });
  expect((await find(fixture().app, "?name=" + create)).total).toBe(0);
  expect((await find(fixture("viewer").app, "?q=tickets")).total).toBe(0);
  expect(
    (await run(app, "read", create, { body: { title: "Denied" } })).status,
  ).toBe(404);
  expect((await run(app, "write", list)).status).toBe(404);
  expect((await run(app, "write", create, { body: {} })).status).toBe(422);
  expect(
    (
      await run(app, "write", create, {
        body: { title: "Denied" },
        url: "/v1/tenants",
      })
    ).status,
  ).toBe(422);
  const reserved = await run(app, "validate", read, {
    path: { id: "summary" },
  });
  expect(await reserved.json()).toMatchObject({
    data: {
      valid: false,
      issues: [{ schemaPath: "#/properties/path", rule: "resourceIdentifier" }],
    },
  });
  for (const id of ["summary", "bulk", "..", "a/b"]) {
    expect((await run(app, "read", read, { path: { id } })).status).toBe(422);
  }
  const created = await run(app, "write", create, {
    body: { title: "A new ticket" },
  });
  expect(created.status, await created.clone().text()).toBe(200);
  const {
    data: { data: record },
  } = (await created.json()) as {
    data: { data: { id: string; _version: number } };
  };
  expect(record.id).toBeTruthy();
  const recordPath = { id: record.id };
  const detail = await run(app, "read", name("detail"), { path: recordPath });
  expect(await detail.json()).toMatchObject({
    data: { data: { record: { title: "A new ticket" } } },
  });
  const groups = await run(app, "read", name("summary"), {
    query: { group: "title" },
  });
  expect(await groups.json()).toMatchObject({
    data: { data: [{ value: "A new ticket", count: 1 }] },
  });
  const note = await run(app, "write", name("note"), {
    path: recordPath,
    body: { body: "Follow up", kind: "call" },
  });
  expect(note.status, await note.clone().text()).toBe(200);
  const activity = await run(app, "read", name("activity"), {
    path: recordPath,
  });
  expect(await activity.text()).toContain("Follow up");
  const views = await run(app, "read", name("views"));
  expect(views.status).toBe(200);
  const history = await run(app, "read", name("history"), { path: recordPath });
  expect(history.status, await history.clone().text()).toBe(200);
  expect(
    (
      await run(app, "read", name("history_version"), {
        path: { ...recordPath, version: "0" },
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await run(app, "write", create, {
        body: { title: "A second ticket" },
      })
    ).status,
  ).toBe(200);
  const firstPage = await run(app, "read", list, { query: { perPage: 1 } });
  const { data: first } = (await firstPage.json()) as {
    data: { data: { id: string }[]; nextCursor: string };
  };
  expect(first.data).toHaveLength(1);
  expect(first.nextCursor).toEqual(expect.any(String));
  const secondPage = await run(app, "read", list, {
    query: { perPage: 1, cursor: first.nextCursor },
  });
  const { data: second } = (await secondPage.json()) as {
    data: { data: { id: string }[]; nextCursor: null };
  };
  expect(second.data).toHaveLength(1);
  expect(first.data[0].id).not.toBe(second.data[0].id);
  expect(second.nextCursor).toBeNull();
  const records = await run(fixture().app, "read", list, {
    query: { perPage: 2 },
  });
  expect(records.status).toBe(200);
  const result = await records.text();
  expect(result).toContain("A new ticket");
  expect(result).not.toContain("Denied");
  const deletion = await run(app, "write", name("delete"), {
    path: recordPath,
    query: { version: record._version },
  });
  expect(deletion.status, await deletion.clone().text()).toBe(200);
  const deleted = (await deletion.json()) as {
    data: { data: { _version: number } };
  };
  const trash = await run(app, "read", list, { query: { trash: true } });
  expect(await trash.json()).toMatchObject({
    data: { data: [{ id: record.id, title: "A new ticket" }], total: 1 },
  });
  const restored = await run(app, "write", name("restore"), {
    path: recordPath,
    body: { version: deleted.data.data._version },
  });
  expect(restored.status, await restored.clone().text()).toBe(200);
  expect(await restored.text()).toContain("A new ticket");
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET is_active=0 WHERE principal_id='admin' AND tenant_id=9471",
  ).run();
  try {
    expect((await run(app, "read", list)).status).toBe(403);
  } finally {
    await env.DB.prepare(
      "UPDATE identity_tenant_membership SET is_active=1 WHERE principal_id='admin' AND tenant_id=9471",
    ).run();
  }
});

it("discovers and invokes only enabled, declared plugin tools and drops stale names", async () => {
  const { app } = fixture("admin", true);
  const manifest = JSON.stringify({
    format: "savia.extension",
    formatVersion: 1,
    id: "custom.echo",
    version: "1.0.0",
    label: "Example",
    description: "Example",
    apiVersion: 1,
  });
  const store = JSON.stringify({
    format: "savia.store",
    formatVersion: 1,
    screens: [{ object: "tasks" }],
    connectors: [
      {
        id: "service",
        label: "Service",
        configSchema: { type: "object" },
        allowedHosts: ["api.example.com"],
      },
    ],
    actions: [
      {
        id: "example",
        kind: "simulation",
        output: { answer: "Example result" },
      },
      {
        id: "update-task",
        kind: "http",
        connector: "service",
        connectionOptional: true,
        request: { method: "POST", url: "https://api.example.com/tasks" },
      },
    ],
    mcpServers: [
      {
        id: "queries",
        label: "Example tools",
        description: "Example queries",
        tools: [
          {
            name: "example",
            actionId: "example",
            description: "Look up an example",
            write: false,
            public: true,
            inputSchema: {
              type: "object",
              properties: { code: { type: "string" } },
              required: ["code"],
            },
          },
          {
            name: "update_task",
            actionId: "update-task",
            description: "Update a task",
            write: true,
            inputSchema: {
              type: "object",
              properties: { recordId: { type: "string" } },
              required: ["recordId"],
            },
          },
        ],
      },
    ],
  });
  await env.DB.prepare(
    "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes) VALUES ('tenant:9471','custom.echo','1.0.0',?,?,'export default {}','test',17)",
  )
    .bind(manifest, store)
    .run();
  await env.DB.prepare(
    "INSERT INTO studio_extension_installations(tenant_id,id,version,manifest,enabled) VALUES ('tenant:9471','custom.echo','1.0.0',?,1)",
  )
    .bind(manifest)
    .run();
  const index = await find(app, "?screen=plugin-studio");
  expect(index.operations.map((operation) => operation.name)).toEqual([
    "savia_list_agent_plugins",
  ]);
  const plugins = await run(app, "read", index.operations[0].name);
  expect(await plugins.json()).toEqual({
    data: { plugins: [{ plugin: "custom.echo", reads: 1, writes: 1 }] },
  });
  const readOnly = fixture("admin").app;
  expect(
    await (await run(readOnly, "read", index.operations[0].name)).json(),
  ).toEqual({
    data: { plugins: [{ plugin: "custom.echo", reads: 1, writes: 0 }] },
  });
  expect((await find(readOnly, "?plugin=custom.echo&effect=write")).total).toBe(
    0,
  );
  const writes = await find(app, "?plugin=custom.echo&effect=write");
  expect(writes.operations).toHaveLength(1);
  const [write] = writes.operations;
  expect(write).toMatchObject({ plugin: "custom.echo", write: true });
  expect(JSON.stringify(write)).not.toContain("api.example.com");
  // No request is sent to the external service. A read call or an invalid
  // write must fail before reaching the plugin action handler.
  expect((await run(app, "read", write.name, { recordId: "1" })).status).toBe(
    404,
  );
  expect((await run(app, "write", write.name, {})).status).toBe(422);
  const restricted = await run(
    fixture("viewer").app,
    "read",
    index.operations[0].name,
  );
  expect(await restricted.json()).toEqual({ data: { plugins: [] } });
  const result = await find(app, "?plugin=custom.echo&effect=read");
  expect(result.total).toBe(1);
  const [tool] = result.operations;
  expect(tool).toMatchObject({
    write: false,
    plugin: "custom.echo",
    inputSchema: { required: ["code"] },
  });
  expect((await run(app, "read", tool.name, { foo: "abc" })).status).toBe(422);
  const response = await run(app, "read", tool.name, { code: "abc" });
  expect(response.status, await response.clone().text()).toBe(200);
  expect(await response.text()).toContain("Example result");
  await env.DB.prepare(
    "UPDATE studio_extension_installations SET enabled=0 WHERE id='custom.echo'",
  ).run();
  expect((await find(app, "?plugin=custom.echo")).total).toBe(0);
  expect(
    await (await run(app, "read", index.operations[0].name)).json(),
  ).toEqual({ data: { plugins: [] } });
  expect((await run(app, "read", tool.name, { code: "abc" })).status).toBe(404);
});

it("limits the read-scope POST exceptions to exact read and validation paths", () => {
  const scope = (suffix: string) =>
    requiredOAuthScope(new Request(path + suffix, { method: "POST" }));
  expect(scope("/read")).toBe(SAVIA_READ_SCOPE);
  expect(scope("/validate")).toBe(SAVIA_READ_SCOPE);
  for (const suffix of [
    "/write",
    "/read/extra",
    "/read/",
    "/validate/",
    "/validate/extra",
    "",
  ]) {
    expect(scope(suffix)).toBe(SAVIA_WRITE_SCOPE);
  }
});

it("groups tools by screen while binding permission reads to the caller and tenant", async () => {
  const { app } = fixture("viewer", true);
  const { operations } = await find(app, "?screen=access-control");
  expect(operations).toHaveLength(1);
  const [own] = operations;
  expect(own).toMatchObject({ screen: "access-control", write: false });
  expect(JSON.stringify(own.inputSchema)).not.toContain("principalId");
  expect(JSON.stringify(own.inputSchema)).not.toContain("scope");
  const current = await run(app, "read", own.name);
  expect(current.status, await current.clone().text()).toBe(200);
  expect(await current.json()).toMatchObject({
    data: { scope: "tenant:9471", principalId: "viewer" },
  });
  for (const query of [{ principalId: "admin" }, { scope: "tenant:9472" }])
    expect((await run(app, "read", own.name, { query })).status).toBe(422);
  const admin = fixture("admin", true).app;
  const roles = await find(
    fixture("admin").app,
    "?screen=access-control&limit=25",
  );
  expect(roles.total).toBeGreaterThan(3);
  expect(roles.operations.every((op) => !op.write)).toBe(true);
  const active = await find(app, "?screen=virtual-employees");
  expect(
    active.operations.every((op) => op.screen === "virtual-employees"),
  ).toBe(true);
  expect(active.operations.map((op) => op.name)).toContain(
    "savia_list_tenant_employees",
  );
  expect((await find(app, "?screen=provider-credentials")).total).toBe(0);
  const request = await find(admin, "?screen=provider-credentials");
  expect(request.total).toBe(1);
  expect(request.operations[0].write).toBe(true);
  expect(JSON.stringify(request.operations[0].inputSchema)).not.toContain(
    "tenantId",
  );
  const workflows = await find(admin, "?screen=domain-operations");
  expect(workflows.total).toBeGreaterThan(0);
  expect(
    workflows.operations.every((op) => op.screen === "domain-operations"),
  ).toBe(true);
});

it("allows versioned local collection design only for managers, including idempotent creation, preview and publishing", async () => {
  const { app } = fixture("admin", true);
  const admin = await find(app, "?screen=page-administrator&limit=25");
  const operation = (label: string) => {
    const found = admin.operations.find((tool) =>
      new RegExp("^savia_" + label + "_[a-f0-9]{12}$").test(tool.name),
    );
    expect(found, label).toBeDefined();
    return found!.name;
  };
  const list = operation("list_workspace_collections");
  const create = operation("create_collection");
  const member = fixture("viewer", true).app;
  const visible = await find(member, "?screen=page-administrator");
  expect(visible.operations).toEqual([]);
  expect((await run(member, "read", list)).status).toBe(404);
  expect((await run(member, "write", create)).status).toBe(404);
  const name = "agent_projects";
  const config = makeConfig({
    title: { type: "Textbox", label: "Project title", required: true },
    internal_note: { type: "Textbox", label: "Internal notes" },
  });
  const input = {
    idempotencyKey: crypto.randomUUID(),
    body: { name, label: "Projects", config },
  };
  const created = await run(app, "write", create, input);
  expect(created.status, await created.clone().text()).toBe(200);
  const {
    data: { data: object },
  } = (await created.json()) as {
    data: { data: { version: number; created_at: string } };
  };
  const identity = { version: object.version, created_at: object.created_at };
  expect(object.version).toBe(1);
  expect((await run(app, "write", create, input)).status).toBe(200);
  expect(
    (
      await run(app, "write", create, {
        ...input,
        body: { ...input.body, label: "Other project" },
      })
    ).status,
  ).toBe(409);
  const path = { name };
  const schema = { ...identity, label: "Project register", config };
  const preview = await run(app, "write", operation("preview_collection"), {
    path,
    body: { object: schema },
  });
  expect(await preview.json()).toMatchObject({
    data: { data: { valid: true } },
  });
  const published = await run(app, "write", operation("publish_collection"), {
    path,
    body: schema,
  });
  expect(published.status, await published.clone().text()).toBe(200);
  expect(await published.json()).toMatchObject({
    data: { data: { version: 2, label: "Project register" } },
  });
  const edit = operation("edit_collection_screen");
  expect(
    (
      await run(app, "write", edit, {
        path,
        body: { ...identity, label: "Old screen" },
      })
    ).status,
  ).toBe(409);
  const current = await run(app, "write", edit, {
    path,
    body: { ...identity, version: 2, label: "New screen" },
  });
  expect(current.status, await current.clone().text()).toBe(200);
  const versions = await run(app, "read", operation("collection_versions"), {
    path,
  });
  expect(versions.status).toBe(200);
  expect(await versions.text()).toContain("Project register");
  expect(await (await run(app, "read", list)).text()).toContain(name);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO access_roles(id,scope,name,label,description,enabled,protected) VALUES ('project-role','tenant:9471','project_role','Project reader','',1,0)",
    ),
    env.DB.prepare(
      "INSERT INTO access_assignments(scope,principal_id,role_id) VALUES ('tenant:9471','viewer','project-role')",
    ),
    ...["collection", "page"].map((kind) =>
      env.DB.prepare(
        "INSERT INTO access_grants(id,scope,role_id,resource,action,predicate,fields) VALUES (?,'tenant:9471','project-role',?,'read',?,?)",
      ).bind(
        "project-" + kind,
        kind + ":" + name,
        '{"all":true}',
        kind === "page" ? "[]" : '["title"]',
      ),
    ),
  ]);
  expect(
    (await find(member, "?screen=page-administrator")).operations.map(
      (op) => op.name,
    ),
  ).toEqual([list]);
  const memberList = await run(member, "read", list);
  expect(memberList.status, await memberList.clone().text()).toBe(200);
  const filtered = await memberList.text();
  expect(filtered).toContain(name);
  expect(filtered).toContain("Project title");
  expect(filtered).not.toContain("internal_note");
  expect((await find(member, "?screen=domain-history")).total).toBe(0);
  const audit = await find(app, "?screen=domain-history");
  expect(audit.total).toBe(1);
  expect(
    (
      await run(app, "read", audit.operations[0].name, {
        query: { object: name },
      })
    ).status,
  ).toBe(200);
});

it("uses the signed-in member's notification inbox and validates the request bodies", async () => {
  // A delivery from an earlier workspace must not appear in this inbox.
  const { app } = fixture("viewer", true);
  const repository = new NotificationRepository(env.DB);
  for (const tenantId of [9471, 9472, "account"] as const) {
    const scope =
      tenantId === "account"
        ? ({ kind: "account", id: "viewer" } as const)
        : ({ kind: "workspace", id: "tenant:" + tenantId } as const);
    const { id } = await repository.accept({
      scope,
      key: "event-" + tenantId,
      actor: { kind: "user", id: "admin" },
      source: { kind: "admin-message", id: "message-" + tenantId },
      title: "Message for " + tenantId,
      body: "Update",
      audience: { kind: "explicit", principals: ["viewer"] },
      createdAt: Date.now(),
      expiresAt: null,
    });
    await env.DB.prepare(
      "INSERT INTO notification_deliveries(id,event_id,scope_kind,scope_id,recipient_id,created_at) VALUES (?,?,?,?,'viewer',?)",
    )
      .bind("notice-" + tenantId, id, scope.kind, scope.id, Date.now())
      .run();
  }
  const inbox = await find(app, "?screen=my-day&limit=25");
  const operation = (route: string) => {
    const found = inbox.operations.find((tool) =>
      tool.description.endsWith("(" + route + ")"),
    );
    expect(found, route).toBeDefined();
    return found!;
  };
  const list = operation("GET /api/notifications");
  const count = operation("GET /api/notifications/count");
  const change = operation("POST /api/notifications/{id}/read");
  const follow = operation("POST /api/notifications/follow");
  expect(change.inputSchema).toMatchObject({
    properties: { body: { required: ["read"] } },
  });
  expect(follow.inputSchema).toMatchObject({
    properties: { body: { required: ["collection"] } },
  });
  expect(
    (await run(app, "write", change.name, { path: { id: "unknown" } })).status,
  ).toBe(422);
  expect(
    (await run(app, "read", list.name, { query: { tenantId: 9472 } })).status,
  ).toBe(422);
  const page = await run(app, "read", list.name, {
    query: { filter: "unread", limit: 10 },
  });
  expect(page.status, await page.clone().text()).toBe(200);
  const messages = await page.text();
  expect(messages).toContain("Message for 9471");
  expect(messages).not.toContain("Message for 9472");
  expect(messages).not.toContain("Message for account");
  expect(
    (await run(app, "read", list.name, { query: { scope: "account" } })).status,
  ).toBe(422);
  for (const id of ["notice-9472", "notice-account"]) {
    const outside = await run(app, "write", change.name, {
      path: { id },
      body: { read: true },
    });
    expect(outside.status).toBe(404);
  }
  const unread = await run(app, "read", count.name, {
    query: { filter: "unread" },
  });
  expect(await unread.json()).toMatchObject({ data: { data: { count: 1 } } });
  expect(
    (
      await run(
        app,
        "write",
        operation("POST /api/notifications/read-all").name,
      )
    ).status,
  ).toBe(200);
  const unreadIds = await env.DB.prepare(
    "SELECT id FROM notification_deliveries WHERE recipient_id='viewer' AND read_at IS NULL ORDER BY id",
  ).all();
  expect(unreadIds.results).toEqual([
    { id: "notice-9472" },
    { id: "notice-account" },
  ]);
  const direct = await app.request(
    base + "/api/notifications?scope=account",
    { headers },
    { DB: env.DB } as never,
  );
  expect(direct.status).toBe(200);
  expect(await direct.text()).toContain("Message for account");
});
