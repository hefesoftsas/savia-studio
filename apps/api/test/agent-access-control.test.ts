import { expect, it } from "vitest";
import { agentOperationScreen } from "@savia/release-catalog/agent-tools";
import { sidebarNavigationItemIds } from "../src/user-preferences/contracts";
import { find, run } from "./agent-fixture";
import { fixture } from "./tenant-mcp-fixture";

it("changes only custom roles and assignments in the selected workspace at the expected revision", async () => {
  const { app } = fixture("admin", true);
  const query = "?screen=access-control&limit=25";
  const { operations } = await find(app, query);
  const operation = (request: string) => {
    const op = operations.find((entry) =>
      entry.description.endsWith("(" + request + ")"),
    );
    expect(op, request).toBeDefined();
    return op!.name;
  };
  const list = operation("GET /v1/access-control/roles");
  const create = operation("POST /v1/access-control/roles");
  const update = operation("PATCH /v1/access-control/roles/{id}");
  const remove = operation("DELETE /v1/access-control/roles/{id}");
  const assign = operation("PUT /v1/access-control/assignments/{principalId}");
  const getAssignments = operation(
    "GET /v1/access-control/assignments/{principalId}",
  );
  const changes = operations.filter((op) => op.write);
  expect(changes).toHaveLength(4);
  for (const op of changes)
    expect(JSON.stringify(op.inputSchema)).not.toContain('"scope"');
  for (const user of [fixture("admin"), fixture("viewer", true)])
    expect((await find(user.app, query + "&effect=write")).total).toBe(0);

  const start = await run(app, "read", list);
  expect(start.status, await start.clone().text()).toBe(200);
  const {
    data: { revision },
  } = (await start.json()) as { data: { revision: number } };
  const role = {
    name: "project_reviewers",
    label: "Reviewers",
    description: "Project reviewers",
    enabled: true,
    expectedRevision: revision,
    grants: [],
  };
  for (const scope of ["platform", "tenant:9472"]) {
    expect(
      (await run(app, "write", create, { body: { ...role, scope } })).status,
    ).toBe(422);
  }
  expect(
    (await run(fixture("viewer", true).app, "write", create, { body: role }))
      .status,
  ).toBe(404);
  const created = await run(app, "write", create, { body: role });
  expect(created.status, await created.clone().text()).toBe(200);
  const {
    data: { id, revision: next },
  } = (await created.json()) as { data: { id: string; revision: number } };
  expect(next).toBe(revision + 1);
  expect(
    (await run(app, "write", update, { path: { id }, body: role })).status,
  ).toBe(409);
  const changed = await run(app, "write", update, {
    path: { id },
    body: { ...role, label: "Assigned reviewers", expectedRevision: next },
  });
  expect(changed.status, await changed.clone().text()).toBe(200);
  const body = { roleIds: [id], expectedRevision: next + 1 };
  const target = { principalId: "viewer" };
  expect(
    (await run(app, "write", assign, { path: { principalId: "other" }, body }))
      .status,
  ).toBe(403);
  expect(
    (
      await run(app, "write", assign, {
        path: target,
        body: { ...body, scope: "platform" },
      })
    ).status,
  ).toBe(422);
  expect((await run(app, "write", assign, { path: target, body })).status).toBe(
    200,
  );
  expect(
    await (await run(app, "read", getAssignments, { path: target })).json(),
  ).toMatchObject({ data: { roleIds: [id], revision: next + 2 } });
  const deletion = { path: { id }, query: { expectedRevision: next + 2 } };
  expect(
    (
      await run(app, "write", remove, {
        ...deletion,
        query: { ...deletion.query, scope: "tenant:9472" },
      })
    ).status,
  ).toBe(422);
  const response = await run(app, "write", remove, deletion);
  expect(response.status, await response.clone().text()).toBe(200);
  expect(
    await (await run(app, "read", getAssignments, { path: target })).json(),
  ).toMatchObject({ data: { roleIds: [], revision: next + 3 } });
});

it("shares authorized tools across overlapping menus without granting global user or tenant access", async () => {
  expect([...agentOperationScreen.options].sort()).toEqual(
    [...sidebarNavigationItemIds, "account"].sort(),
  );
  const admin = fixture("admin", true).app;
  const member = fixture("viewer", true).app;
  expect((await find(member, "?screen=users")).total).toBe(0);
  const users = await find(admin, "?screen=users&limit=25");
  expect(users.total).toBe(3);
  const members = users.operations.find((op) =>
    op.description.endsWith("(GET /v1/access-control/members)"),
  )!;
  expect(members.screen).toBe("users");
  const access = await find(admin, "?screen=access-control&limit=25");
  expect(access.operations.map((op) => op.name)).toContain(members.name);
  expect((await find(admin, "?name=" + members.name)).total).toBe(1);
  const visible = await run(admin, "read", members.name);
  const result = (await visible.json()) as {
    data: { members: { id: string }[] };
  };
  expect(result.data.members.map((row) => row.id).sort()).toEqual([
    "admin",
    "viewer",
  ]);
  for (const user of [admin, member]) {
    const tenants = await find(user, "?screen=tenants&limit=25");
    const current = tenants.operations.find((op) =>
      op.description.endsWith("(GET /v1/tenants/9471)"),
    )!;
    expect(current.screen).toBe("tenants");
    expect(
      (await run(user, "read", current.name, { path: { tenantId: 9472 } }))
        .status,
    ).toBe(422);
    expect(await (await run(user, "read", current.name)).json()).toMatchObject({
      data: { data: { id: 9471 } },
    });
  }
  const studio = await find(admin, "?screen=studio&limit=25");
  expect(
    studio.operations.some((op) =>
      op.name.startsWith("savia_list_workspace_collections_"),
    ),
  ).toBe(true);
  expect(studio.operations.every((op) => op.screen === "studio")).toBe(true);
});
