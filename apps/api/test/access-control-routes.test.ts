import { beforeAll, it, expect } from "vitest";
import { createAccessFixture } from "./access-control-fixtures";
import { createTestApp } from "./test-app";
import type { RealtimeHubClient } from "../src/realtime/hub-client";
import { createApp } from "../src/app";
let f: Awaited<ReturnType<typeof createAccessFixture>>;
beforeAll(async () => {
  f = await createAccessFixture();
});
const prefix = "/v1/access-control";

function afterFirstMatchingRead(
  db: D1Database,
  queryPart: string,
  commit: () => Promise<unknown>,
) {
  let committed = false;
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(statement, {
      get(target, property) {
        if (property === "bind")
          return (...values: unknown[]) => wrap(target.bind(...values));
        if (property === "all")
          return async () => {
            const result = await target.all();
            if (!committed) {
              committed = true;
              await commit();
            }
            return result;
          };
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  return new Proxy(db, {
    get(target, property) {
      if (property === "prepare") {
        return (sql: string) => {
          const statement = target.prepare(sql);
          return sql.includes(queryPart) ? wrap(statement) : statement;
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

it("returns assignment IDs and revision from one database snapshot", async () => {
  const scope = "tenant:101";
  const viewer = f.principalId("viewer");
  const operator = f.principalId("operator");
  const tenantAdmin = f.principalId("tenant_admin");
  const firstRole = "snapshot-first";
  const secondRole = "snapshot-second";
  const disabledRole = "snapshot-disabled";
  const protectedRole = "snapshot-protected";
  await f.db.batch([
    f.db
      .prepare(
        "INSERT OR IGNORE INTO access_revisions(scope,revision) VALUES(?,0)",
      )
      .bind(scope),
    f.db
      .prepare(
        "INSERT INTO access_roles(id,scope,name,label,description,enabled,protected) VALUES(?,?,?,?,'',1,0)",
      )
      .bind(firstRole, scope, firstRole, firstRole),
    f.db
      .prepare(
        "INSERT INTO access_roles(id,scope,name,label,description,enabled,protected) VALUES(?,?,?,?,'',1,0)",
      )
      .bind(secondRole, scope, secondRole, secondRole),
    f.db
      .prepare(
        "INSERT INTO access_roles(id,scope,name,label,description,enabled,protected) VALUES(?,?,?,?,'',0,0)",
      )
      .bind(disabledRole, scope, disabledRole, disabledRole),
    f.db
      .prepare(
        "INSERT INTO access_roles(id,scope,name,label,description,enabled,protected) VALUES(?,?,?,?,'',1,1)",
      )
      .bind(protectedRole, scope, protectedRole, protectedRole),
    f.db
      .prepare(
        "INSERT INTO access_assignments(scope,principal_id,role_id) VALUES(?,?,?)",
      )
      .bind(scope, viewer, firstRole),
    f.db
      .prepare(
        "INSERT INTO access_assignments(scope,principal_id,role_id) VALUES(?,?,?)",
      )
      .bind(scope, operator, disabledRole),
    f.db
      .prepare(
        "INSERT INTO access_assignments(scope,principal_id,role_id) VALUES(?,?,?)",
      )
      .bind(scope, tenantAdmin, protectedRole),
  ]);
  const before = await f.db
    .prepare("SELECT revision FROM access_revisions WHERE scope=?")
    .bind(scope)
    .first<{ revision: number }>();
  const actor = await f.actor("agency_admin");
  const interposedDb = afterFirstMatchingRead(
    f.db,
    "FROM access_assignments",
    () =>
      f.db.batch([
        f.db
          .prepare(
            "DELETE FROM access_assignments WHERE scope=? AND principal_id=?",
          )
          .bind(scope, viewer),
        f.db
          .prepare(
            "INSERT INTO access_assignments(scope,principal_id,role_id) VALUES(?,?,?)",
          )
          .bind(scope, viewer, secondRole),
        f.db
          .prepare(
            "UPDATE access_revisions SET revision=revision+1 WHERE scope=?",
          )
          .bind(scope),
      ]),
  );
  const app = createApp(interposedDb, undefined, undefined, {
    authenticate: async () => actor,
  });

  const response = await app.request(
    `${prefix}/assignments/${viewer}?scope=${scope}`,
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    revision: before!.revision,
    roleIds: [firstRole],
  });
  const committedRevision = await f.db
    .prepare("SELECT revision FROM access_revisions WHERE scope=?")
    .bind(scope)
    .first<{ revision: number }>();
  expect(committedRevision?.revision).toBe(before!.revision + 1);
  const staleWrite = await app.request(`${prefix}/assignments/${viewer}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      scope,
      roleIds: [],
      expectedRevision: before!.revision,
    }),
  });
  expect(staleWrite.status).toBe(409);

  const empty = await app.request(
    `${prefix}/assignments/${operator}?scope=${scope}`,
  );
  expect(await empty.json()).toEqual({
    revision: committedRevision!.revision,
    roleIds: [disabledRole],
  });
  const protectedOnly = await app.request(
    `${prefix}/assignments/${tenantAdmin}?scope=${scope}`,
  );
  expect(await protectedOnly.json()).toEqual({
    revision: committedRevision!.revision,
    roleIds: [],
  });
});

it("returns not found for principals that cannot receive tenant assignments", async () => {
  const scope = "tenant:101";
  const inactiveMember = "acl-inactive-member";
  const inactivePrincipal = "acl-inactive-principal";
  const removedMember = "acl-removed-member";
  await f.db.batch([
    f.db
      .prepare(
        "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES (?,'test',?,?,?,1,'2026-01-01','2026-01-01')",
      )
      .bind(
        inactiveMember,
        inactiveMember,
        inactiveMember + "@acl.test",
        inactiveMember,
      ),
    f.db
      .prepare(
        "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES (?, ?,101,'viewer',0,'2026-01-01','2026-01-01')",
      )
      .bind("acl-inactive-membership", inactiveMember),
    f.db
      .prepare(
        "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES (?,'test',?,?,?,0,'2026-01-01','2026-01-01')",
      )
      .bind(
        inactivePrincipal,
        inactivePrincipal,
        inactivePrincipal + "@acl.test",
        inactivePrincipal,
      ),
    f.db
      .prepare(
        "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES (?, ?,101,'viewer',1,'2026-01-01','2026-01-01')",
      )
      .bind("acl-inactive-principal-membership", inactivePrincipal),
    f.db
      .prepare(
        "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES (?,'test',?,?,?,1,'2026-01-01','2026-01-01')",
      )
      .bind(
        removedMember,
        removedMember,
        removedMember + "@acl.test",
        removedMember,
      ),
  ]);
  const actor = await f.actor("agency_admin");
  const app = createApp(f.db, undefined, undefined, {
    authenticate: async () => actor,
  });

  for (const principalId of [
    inactiveMember,
    inactivePrincipal,
    removedMember,
    "acl-nonexistent-principal",
  ]) {
    const response = await app.request(
      `${prefix}/assignments/${principalId}?scope=${scope}`,
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "PRINCIPAL_NOT_FOUND", message: "User not found." },
    });
  }

  const platformActor = await f.actor("platform_admin");
  const platformApp = createApp(f.db, undefined, undefined, {
    authenticate: async () => platformActor,
  });
  const platformAssignment = await platformApp.request(
    `${prefix}/assignments/${removedMember}?scope=platform`,
  );
  expect(platformAssignment.status).toBe(200);
  expect(await platformAssignment.json()).toMatchObject({ roleIds: [] });
});

it("searches workspace members by literal, case-insensitive name or email", async () => {
  for (const [id, displayName] of [
    ["acl-member-search-exact", "Literal_Name"],
    ["acl-member-search-similar", "LiteralXName"],
  ]) {
    await f.db.batch([
      f.db
        .prepare(
          "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES (?,'test',?,?,?,1,'2026-01-01','2026-01-01')",
        )
        .bind(id, id, `${displayName}@acl.test`, displayName),
      f.db
        .prepare(
          "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES (?, ?,101,'viewer',1,'2026-01-01','2026-01-01')",
        )
        .bind(`${id}-membership`, id),
    ]);
  }
  const actor = await f.actor("agency_admin");
  const app = createApp(f.db, undefined, undefined, {
    authenticate: async () => actor,
  });
  for (const q of ["literal_name", "literal_name@acl.test"]) {
    const query = new URLSearchParams({ scope: "tenant:101", q });
    const response = await app.request(`${prefix}/members?${query}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      members: [
        {
          id: "acl-member-search-exact",
          displayName: "Literal_Name",
          email: "Literal_Name@acl.test",
        },
      ],
    });
  }
});

it("retries the role catalog when a role changes during the read", async () => {
  const scope = "tenant:101";
  const roleId = "catalog-snapshot-role";
  await f.db.batch([
    f.db
      .prepare(
        "INSERT OR IGNORE INTO access_revisions(scope,revision) VALUES(?,0)",
      )
      .bind(scope),
    f.db
      .prepare(
        "INSERT INTO access_roles(id,scope,name,label,description,enabled,protected) VALUES(?,?,?,?,'',1,0)",
      )
      .bind(roleId, scope, roleId, "Previous label"),
  ]);
  const before = await f.db
    .prepare("SELECT revision FROM access_revisions WHERE scope=?")
    .bind(scope)
    .first<{ revision: number }>();
  const actor = await f.actor("agency_admin");
  const interposedDb = afterFirstMatchingRead(
    f.db,
    "SELECT * FROM access_roles WHERE scope=? ORDER BY",
    () =>
      f.db.batch([
        f.db
          .prepare("UPDATE access_roles SET label=? WHERE scope=? AND id=?")
          .bind("Current label", scope, roleId),
        f.db
          .prepare(
            "UPDATE access_revisions SET revision=revision+1 WHERE scope=?",
          )
          .bind(scope),
      ]),
  );
  const app = createApp(interposedDb, undefined, undefined, {
    authenticate: async () => actor,
  });
  const response = await app.request(`${prefix}/roles?scope=${scope}`);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    revision: before!.revision + 1,
    roles: expect.arrayContaining([
      expect.objectContaining({
        id: roleId,
        label: "Current label",
      }),
    ]),
  });
});

it("returns the access recovery response when an assignment transaction loses a serialization race", async () => {
  const scope = "tenant:101";
  const actor = await f.actor("agency_admin");
  const revision = await f.db
    .prepare("SELECT revision FROM access_revisions WHERE scope=?")
    .bind(scope)
    .first<{ revision: number }>();
  const db = new Proxy(f.db, {
    get(target, property) {
      if (property === "batch") {
        return async () => {
          throw Object.assign(new Error("serialization failure"), {
            code: "40001",
          });
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const app = createApp(db, undefined, undefined, {
    authenticate: async () => actor,
  });
  const response = await app.request(
    `${prefix}/assignments/${f.principalId("viewer")}`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scope,
        roleIds: [],
        expectedRevision: revision?.revision ?? 0,
      }),
    },
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    error: { code: "ACCESS_CHANGED" },
  });
});

it("lets agency administrators create and assign business roles", async () => {
  const listed = await f.request(
    "agency_admin",
    101,
    prefix + "/roles?scope=tenant:101",
  );
  expect(listed.status).toBe(200);
  const { revision } = (await listed.json()) as { revision: number };
  const created = await f.request("agency_admin", 101, prefix + "/roles", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      scope: "tenant:101",
      name: "claims",
      label: "Claims reviewer",
      description: "",
      enabled: true,
      expectedRevision: revision,
      grants: [
        {
          resource: "collection:acl_contacts",
          action: "read",
          predicate: { all: true },
          fields: ["name"],
        },
      ],
    }),
  });
  expect(created.status).toBe(201);
  const role = (await created.json()) as { id: string; revision: number };
  const assigned = await f.request(
    "agency_admin",
    101,
    prefix + "/assignments/" + f.principalId("viewer"),
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scope: "tenant:101",
        roleIds: [role.id],
        expectedRevision: role.revision,
      }),
    },
  );
  expect(assigned.status).toBe(200);
  const effective = await f.request(
    "viewer",
    101,
    prefix + "/effective?scope=tenant:101",
  );
  expect(effective.status).toBe(200);
  expect(effective.headers.get("cache-control")).toBe("no-store");
  expect(await effective.text()).toContain("collection:acl_contacts");
});
it("blocks foreign scopes and previewing other users", async () => {
  expect(
    (await f.request("agency_admin", 101, prefix + "/roles?scope=tenant:102"))
      .status,
  ).toBe(403);
  expect(
    (await f.request("viewer", 101, prefix + "/roles?scope=tenant:101")).status,
  ).toBe(403);
  expect(
    (
      await f.request(
        "viewer",
        101,
        prefix +
          "/effective?scope=tenant:101&principalId=" +
          f.principalId("agency_admin"),
      )
    ).status,
  ).toBe(403);
});
it("returns derived system roles through the validated roles endpoint", async () => {
  const response = await f.request(
    "platform_admin",
    102,
    prefix + "/roles?scope=tenant:102",
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    roles: [
      {
        id: "builtin:tenant:102:platform_admin",
        source: "system",
        protected: true,
        assignedUsers: [
          expect.objectContaining({ id: f.principalId("platform_admin") }),
        ],
      },
    ],
  });
});
it("creates an empty-grant custom role in tenant:0 through the API", async () => {
  const list = await f.request(
    "platform_admin",
    101,
    prefix + "/roles?scope=tenant:0",
  );
  expect(list.status).toBe(200);
  const { revision } = (await list.json()) as { revision: number };
  const response = await f.request("platform_admin", 101, prefix + "/roles", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      scope: "tenant:0",
      name: "ui_creation_check",
      label: "UI creation check",
      description: "",
      enabled: true,
      expectedRevision: revision,
      grants: [],
    }),
  });
  expect(response.status).toBe(201);
});
it("returns only scope members and rejects stale updates", async () => {
  const members = await f.request(
    "agency_admin",
    101,
    prefix + "/members?scope=tenant:101",
  );
  expect(members.status).toBe(200);
  expect(await members.text()).toContain(f.principalId("viewer"));
  const stale = await f.request("agency_admin", 101, prefix + "/roles", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      scope: "tenant:101",
      name: "stale",
      label: "Stale",
      description: "",
      enabled: true,
      expectedRevision: 0,
      grants: [],
    }),
  });
  expect(stale.status).toBe(409);
});

it("publishes tenant-scoped hints after successful role and assignment changes", async () => {
  const published: Array<{ room: string; event: Record<string, unknown> }> = [];
  const hub: RealtimeHubClient = {
    publish(room, event) {
      published.push({ room, event });
    },
    async issue() {
      return { ticket: "ticket", expiresAt: new Date().toISOString() };
    },
    async forward() {
      return new Response(null, { status: 204 });
    },
  };
  const actor = await f.actor("agency_admin");
  const app = createTestApp({
    auth: { authenticate: async () => actor },
    realtime: hub,
  });
  const current = await app.request(prefix + "/roles?scope=tenant:101");
  const { revision } = (await current.json()) as { revision: number };
  const created = await app.request(prefix + "/roles", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      scope: "tenant:101",
      name: "realtime_role",
      label: "Realtime role",
      description: "",
      enabled: true,
      expectedRevision: revision,
      grants: [],
    }),
  });
  expect(created.status).toBe(201);
  const role = (await created.json()) as { id: string; revision: number };

  const invalidUpdate = await app.request(prefix + "/roles/" + role.id, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      scope: "tenant:101",
      name: "realtime_role",
      label: "Stale role",
      description: "",
      enabled: true,
      expectedRevision: revision,
      grants: [],
    }),
  });
  expect(invalidUpdate.status).toBe(409);
  expect(published).toHaveLength(1);

  const assignment = await app.request(
    prefix + "/assignments/" + f.principalId("viewer"),
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scope: "tenant:101",
        roleIds: [role.id],
        expectedRevision: role.revision,
      }),
    },
  );
  expect(assignment.status).toBe(200);
  const assigned = (await assignment.json()) as { revision: number };

  const updated = await app.request(prefix + "/roles/" + role.id, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      scope: "tenant:101",
      name: "realtime_role",
      label: "Updated realtime role",
      description: "",
      enabled: true,
      expectedRevision: assigned.revision,
      grants: [],
    }),
  });
  expect(updated.status).toBe(200);
  const saved = (await updated.json()) as { revision: number };
  const deleted = await app.request(
    `${prefix}/roles/${role.id}?scope=tenant:101&expectedRevision=${saved.revision}`,
    { method: "DELETE" },
  );
  expect(deleted.status).toBe(200);
  expect(
    published.map(({ room, event }) => [
      room,
      event.topic,
      event.type,
      event.id,
    ]),
  ).toEqual([
    ["tenant:101", "access-control", "created", role.id],
    ["tenant:101", "access-control", "updated", f.principalId("viewer")],
    ["principal:" + f.principalId("viewer"), "account", "updated", undefined],
    ["tenant:101", "access-control", "updated", role.id],
    ["principal:" + f.principalId("viewer"), "account", "updated", undefined],
    ["tenant:101", "access-control", "deleted", role.id],
    ["principal:" + f.principalId("viewer"), "account", "updated", undefined],
  ]);
});

it("lists large role catalogs and loads the permissions of a user with 100 custom roles", async () => {
  const scope = "tenant:101";
  const viewer = f.principalId("viewer");
  const roleIds = Array.from({ length: 100 }, (_, index) => `bulk-${index}`);
  for (const id of [...roleIds, "bulk-unassigned"]) {
    await f.db
      .prepare(
        "INSERT INTO access_roles(id,scope,name,label,description,enabled,protected) VALUES(?,?,?,?,'',1,0)",
      )
      .bind(id, scope, id, id)
      .run();
  }
  await f.db.batch([
    ...roleIds.map((id) =>
      f.db
        .prepare(
          "INSERT INTO access_assignments(scope,principal_id,role_id) VALUES(?,?,?)",
        )
        .bind(scope, viewer, id),
    ),
    ...["bulk-99", "bulk-unassigned"].map((id) =>
      f.db
        .prepare(
          "INSERT INTO access_grants(id,scope,role_id,resource,action,predicate,fields) VALUES(?,?,?,'collection:acl_contacts','read',?,?)",
        )
        .bind(`${id}-grant`, scope, id, '{"all":true}', '["name"]'),
    ),
  ]);

  const [catalog, effective] = await Promise.all([
    f.request("agency_admin", 101, `${prefix}/roles?scope=${scope}`),
    f.request("viewer", 101, `${prefix}/effective?scope=${scope}`),
  ]);
  expect([catalog.status, effective.status]).toEqual([200, 200]);

  const { roles } = await catalog.json<{ roles: Array<{ id: string }> }>();
  const bulkRoles = roles.filter(({ id }) => id.startsWith("bulk-"));
  expect(bulkRoles.map(({ id }) => id).sort()).toEqual(
    [...roleIds, "bulk-unassigned"].sort(),
  );
  expect(bulkRoles.find(({ id }) => id === "bulk-99")).toMatchObject({
    assignedUsers: [{ id: viewer }],
    grants: [{ id: "bulk-99-grant" }],
  });
  expect(bulkRoles.find(({ id }) => id === "bulk-unassigned")).toMatchObject({
    assignedUsers: [],
    grants: [{ id: "bulk-unassigned-grant" }],
  });
  const { grants } = await effective.json<{ grants: Array<{ id: string }> }>();
  expect(
    grants.map(({ id }) => id).filter((id) => id.startsWith("bulk-")),
  ).toEqual(["bulk-99-grant"]);
});
