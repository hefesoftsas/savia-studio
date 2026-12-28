import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

/** The disposable platform principal has no implicit default. Pick the new
 * tenant through its existing UI API, then exercise a read-only /mcp token. */
export async function verifyDelegatedOperations({
  page,
  origin,
  tenant,
  task,
  recordId,
  call,
}) {
  const selected = await page.request.put("/v1/assistant/active-tenant", {
    headers: { origin },
    data: { tenantId: tenant },
  });
  expect(selected.status()).toBe(200);
  const context = await call("savia_get_context", {});
  expect(context.isError).not.toBe(true);
  expect(JSON.stringify(context)).toContain("Task team");
  const identity = await page.request.get("/v1/identity/me");
  expect(identity.status()).toBe(200);
  const principal = (await identity.json()).data;
  const account = await call("savia_find_operations", { screen: "account" });
  expect(account.isError).not.toBe(true);
  const [profile] = JSON.parse(account.content[0].text).operations;
  expect(profile).toMatchObject({
    name: "savia_read_my_profile",
    write: false,
  });
  const represented = await call("savia_read_operation", {
    tenantId: tenant,
    name: profile.name,
    arguments: {},
  });
  expect(represented.isError).not.toBe(true);
  expect(JSON.parse(represented.content[0].text)).toEqual({
    principalId: principal.id,
    displayName: principal.attributes.displayName ?? null,
  });
  const index = await call("savia_find_operations", {
    screen: "plugin-studio",
  });
  expect(index.isError).not.toBe(true);
  const { operations } = JSON.parse(index.content[0].text);
  expect(operations.map((op) => op.name)).toEqual(["savia_list_agent_plugins"]);
  const installed = await call("savia_read_operation", {
    tenantId: tenant,
    name: operations[0].name,
    arguments: {},
  });
  expect(installed.isError).not.toBe(true);
  expect(JSON.parse(installed.content[0].text)).toMatchObject({
    plugins: expect.arrayContaining([
      expect.objectContaining({
        plugin: "custom.example-tasks",
        collections: expect.arrayContaining(["example_tasks"]),
        writes: 0,
      }),
    ]),
  });
  const available = await call("savia_list_screens", {
    q: "custom.example-tasks",
  });
  expect(available.isError).not.toBe(true);
  const { screens } = JSON.parse(available.content[0].text);
  expect(screens).toMatchObject([
    {
      id: "plugin:custom.example-tasks",
      operationFilter: { plugin: "custom.example-tasks" },
      writes: 0,
    },
  ]);
  expect(screens[0].reads).toBeGreaterThan(0);
  const plugin = await call(
    "savia_find_operations",
    screens[0].operationFilter,
  );
  expect(plugin.isError).not.toBe(true);
  expect(JSON.stringify(plugin)).toContain(task.name);
  const input = { tenantId: tenant, name: task.name, arguments: { recordId } };
  const validated = await call("savia_validate_operation", input);
  expect(validated.isError).not.toBe(true);
  expect(JSON.parse(validated.content[0].text)).toEqual({
    tenantId: tenant,
    name: task.name,
    valid: true,
    write: false,
    issues: [],
  });
  const read = await call("savia_read_operation", input);
  expect(read.isError).not.toBe(true);
  expect(JSON.stringify(read)).toContain("Only this team");
  const wrongWorkspace = await call("savia_read_operation", {
    ...input,
    tenantId: 0,
  });
  expect(wrongWorkspace.isError).toBe(true);
  const write = await call("savia_write_operation", input);
  expect(write.isError).toBe(true);
  expect(JSON.stringify(write)).toContain("INSUFFICIENT_SCOPE");
}

/** Uses the browser's real registry, without injecting a WebMCP polyfill. */
export async function verifyWebMcp({ member, tenant, task, recordId, api }) {
  const waitFor = async (name, prefix = false) => {
    let selected;
    await expect
      .poll(async () => {
        const names = await member.evaluate(
          async () =>
            (await document.modelContext?.getTools())?.map(
              (tool) => tool.name,
            ) ?? [],
        );
        selected = names.find((candidate) =>
          prefix ? candidate.startsWith(name) : candidate === name,
        );
        return selected;
      })
      .toBeTruthy();
    return selected;
  };
  const call = (name, input = {}) =>
    member.evaluate(
      async ({ name, input }) => {
        const context = document.modelContext;
        const tool = (await context.getTools()).find(
          (tool) => tool.name === name,
        );
        if (!tool) throw new Error("Missing WebMCP tool " + name);
        const result = await context.executeTool(tool, input);
        return typeof result === "string" ? JSON.parse(result) : result;
      },
      { name, input },
    );
  await waitFor("savia_find_operations");
  expect(await call("savia_get_context")).toMatchObject({ tenantId: tenant });
  const page = await call("savia_find_operations", {
    plugin: "custom.example-tasks",
  });
  expect(page.operations.map((tool) => tool.name)).toContain(task.name);
  const read = await call("savia_read_operation", {
    tenantId: tenant,
    name: task.name,
    arguments: { recordId },
  });
  expect(read.ok).toBe(true);
  expect(JSON.stringify(read.data)).toContain("Only this team");
  const id = `page:${tenant}:example_tasks`;
  await expect
    .poll(async () =>
      (await call("savia_list_screens", { q: "example_tasks" })).screens.map(
        (s) => s.id,
      ),
    )
    .toContain(id);
  expect(await call("savia_open_screen", { id })).toMatchObject({ ok: true });
  const direct = await waitFor("savia_example_tasks_create_", true);
  // A record-backed plugin is also discoverable directly on its collection.
  await waitFor(task.name);
  const directPluginRead = await call(task.name, { recordId });
  expect(directPluginRead.ok).toBe(true);
  expect(JSON.stringify(directPluginRead.data)).toContain("Only this team");
  // This Store screen renders inside its own sandbox. The WebMCP tools
  // stay in the host and the plugin receives the usual replica updates.
  const workbench = member.frameLocator('iframe[title="Example Tasks"]');
  await expect(
    workbench.getByText("Only this team", { exact: true }).first(),
  ).toBeVisible({ timeout: 20000 });
  const title = "Created through WebMCP";
  const propose = () => call(direct, { body: { name: title } });
  const review = member.getByRole("dialog", {
    name: /Revisar cambio del agente|Review agent change|Revisar alteração do agente/,
  });
  const count = async () => {
    const response = await member.request.get(api + "/records/example_tasks");
    expect(response.status()).toBe(200);
    return (await response.json()).data.filter((row) => row.name === title)
      .length;
  };
  const invalid = await call("savia_validate_operation", {
    tenantId: tenant,
    name: direct,
    arguments: { body: {} },
  });
  expect(invalid).toMatchObject({
    ok: true,
    operation: { name: direct, write: true },
    valid: false,
    issues: expect.arrayContaining([
      { schemaPath: "#/properties/body/required", rule: "required" },
    ]),
  });
  const valid = await call("savia_validate_operation", {
    tenantId: tenant,
    name: direct,
    arguments: { body: { name: title } },
  });
  expect(valid).toMatchObject({ ok: true, valid: true, issues: [] });
  await expect(review).not.toBeVisible();
  expect(await count()).toBe(0);
  const decide = async (name) => {
    const [result] = await Promise.all([
      propose(),
      (async () => {
        await expect(review).toContainText(title);
        await review.getByRole("button", { name }).click();
      })(),
    ]);
    return result;
  };
  expect(await decide(/^(Cancelar|Cancel)$/)).toMatchObject({
    ok: false,
    error: { code: "DECLINED" },
  });
  expect(await count()).toBe(0);
  expect(
    await decide(/^(Aprobar una vez|Approve once|Aprovar uma vez)$/),
  ).toMatchObject({ ok: true });
  expect(await count()).toBe(1);
  await expect(review).not.toBeVisible();
  await expect(workbench.getByText(title, { exact: true }).first()).toBeVisible(
    {
      timeout: 20000,
    },
  );

  // A manager can design a collection and navigate to it without reloading.
  const design = await call("savia_find_operations", {
    screen: "page-administrator",
    effect: "write",
    limit: 25,
  });
  const create = design.operations.find((op) =>
    /^savia_create_collection_[a-f0-9]{12}$/.test(op.name),
  );
  expect(create).toBeDefined();
  const name = "browser_projects";
  const writes = [];
  const trackWrite = (response) => {
    if (
      new URL(response.url()).pathname ===
      `/v1/tenants/${tenant}/agent-tools/write`
    )
      writes.push(response.status());
  };
  member.on("response", trackWrite);
  const [created] = await Promise.all([
    call("savia_write_operation", {
      tenantId: tenant,
      name: create.name,
      arguments: {
        idempotencyKey: randomUUID(),
        body: {
          name,
          label: "Browser projects",
          config: {
            version: 2,
            fields: {
              title: { type: "Textbox", label: "Title", required: true },
            },
            fieldOrder: ["title"],
          },
        },
      },
    }),
    (async () => {
      await expect(review).toContainText("Browser projects");
      await review
        .getByRole("button", {
          name: /^(Aprobar una vez|Approve once|Aprovar uma vez)$/,
        })
        .click();
    })(),
  ]);
  member.off("response", trackWrite);
  const objects = await member.request.get(api + "/objects");
  expect(objects.status()).toBe(200);
  const stored = (await objects.json()).data.filter(
    (object) => object.name === name,
  );
  expect(
    created,
    `Collection result ${created.error?.code ?? "OK"}, write statuses ${writes.join(",")}, stored ${stored.length}`,
  ).toMatchObject({ ok: true });
  expect(writes).toEqual([200]);
  expect(stored).toHaveLength(1);
  await expect
    .poll(
      async () => {
        const result = await call("savia_list_screens", { q: name });
        return result.screens.map((screen) => screen.id);
      },
      { timeout: 20000 },
    )
    .toContain(`page:${tenant}:${name}`);
  await expect(
    member.getByRole("link", { name: /^Browser projects/ }).first(),
  ).toBeVisible({ timeout: 20000 });
}

/** A separate client gets explicit write consent from the tenant member.
 * Discover the operation via the real MCP transport, then verify through
 * the authenticated application rather than trusting the tool's reply. */
export async function verifyDelegatedWrite({
  member,
  request,
  discovery,
  callback,
  origin,
  tenant,
  api,
  authorize,
  rpc,
  rpcBody,
}) {
  const scope = "openid savia.api.read savia.api.write offline_access";
  const registration = await request.post(discovery.registration_endpoint, {
    data: {
      client_name: "Disposable workspace writer",
      application_type: "native",
      redirect_uris: [callback],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope,
    },
  });
  expect(registration.status()).toBe(201);
  const { client_id } = await registration.json();
  const token = await authorize(client_id, origin + "/mcp", scope);
  const call = async (name, args) =>
    rpcBody(await rpc(request, token, "tools/call", { name, arguments: args }));
  const found = await call("savia_find_operations", {
    plugin: "custom.example-tasks",
    collection: "example_tasks",
    effect: "write",
    limit: 25,
  });
  expect(found.isError).not.toBe(true);
  const catalog = JSON.parse(found.content[0].text);
  expect(catalog.tenantId).toBe(tenant);
  const create = catalog.operations.find((op) =>
    /^savia_plugin_record_example_tasks_create_[a-f0-9]{12}$/.test(op.name),
  );
  expect(create).toMatchObject({
    write: true,
    plugin: "custom.example-tasks",
    collection: "example_tasks",
  });
  const title = "Created through delegated MCP";
  const input = {
    tenantId: tenant,
    name: create.name,
    arguments: { body: { name: title } },
  };
  const validation = await call("savia_validate_operation", input);
  expect(validation.isError).not.toBe(true);
  expect(JSON.parse(validation.content[0].text)).toEqual({
    tenantId: tenant,
    name: create.name,
    write: true,
    valid: true,
    issues: [],
  });
  const before = await member.request.get(api + "/records/example_tasks");
  expect(before.status()).toBe(200);
  expect(
    (await before.json()).data.filter((row) => row.name === title),
  ).toHaveLength(0);
  const write = await call("savia_write_operation", input);
  expect(write.isError).not.toBe(true);
  const stored = await member.request.get(api + "/records/example_tasks");
  expect(stored.status()).toBe(200);
  expect(
    (await stored.json()).data.filter((row) => row.name === title),
  ).toHaveLength(1);
}
