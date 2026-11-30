import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { AppActor } from "../src/auth/types";
import { createApp } from "../src/app";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([left], [right]) => left.localeCompare(right));

beforeAll(async () => {
  for (const [, sql] of migrations) {
    for (const statement of sql.split("--> statement-breakpoint")) {
      const normalized = statement.replace(/^--.*$/gm, "").trim();
      if (normalized) await env.DB.exec(normalized.replace(/\s+/g, " "));
    }
  }
  for (const tenantId of [9471, 9472]) {
    await env.DB.prepare(
      "INSERT INTO tenants(id,id_slug,name,is_active,created_at,updated_at) VALUES (?,?,?,1,'2026-09-05','2026-09-05')",
    )
      .bind(tenantId, `workspace-${tenantId}`, `Workspace ${tenantId}`)
      .run();
  }
  for (const [id, tenantId, role] of [
    ["admin", 9471, "tenant_admin"],
    ["viewer", 9471, "viewer"],
    ["other", 9472, "viewer"],
  ] as const) {
    await env.DB.prepare(
      "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES (?,'savia:test',?,?,?,1,'2026-09-05','2026-09-05')",
    )
      .bind(id, id, `${id}@example.test`, id)
      .run();
    await env.DB.prepare(
      "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES (?,?,?,?,1,'2026-09-05','2026-09-05')",
    )
      .bind(id, id, tenantId, role)
      .run();
  }
  await env.DB.prepare(
    "INSERT INTO access_roles(id,scope,name,label) VALUES ('recording-reviewers','tenant:9471','reviewers','Reviewers')",
  ).run();
});

function appFor(id: string) {
  const tenantId = id === "other" ? 9472 : 9471;
  const actor = {
    principal: { id, isActive: true },
    globalRoles: [],
    memberships: [
      {
        tenantId,
        isActive: true,
        role: id === "admin" ? "tenant_admin" : "viewer",
      },
    ],
  } as AppActor;
  return createApp(env.DB, undefined, undefined, {
    authenticate: async () => actor,
  });
}

const current = "/v1/workspace-options";
const config = "/v1/tenants/9471/workspace-options";
const patch = (enabled: boolean, roleIds: string[] | null) => ({
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ enabled, roleIds }),
});

it("evaluates each option against its tenant and the member's enabled roles", async () => {
  const admin = appFor("admin");
  const viewer = appFor("viewer");
  const other = appFor("other");
  expect((await viewer.request(current)).status).toBe(200);
  expect(
    (await viewer.request(config + "/pages", patch(false, null))).status,
  ).toBe(403);
  expect((await other.request(config)).status).toBe(403);
  expect(
    (
      await admin.request(
        config + "/pages",
        patch(true, ["builtin:tenant:9472:viewer"]),
      )
    ).status,
  ).toBe(422);
  expect(
    (await admin.request(config + "/bookings", patch(false, null))).status,
  ).toBe(200);
  expect(
    (
      await admin.request(
        config + "/pages",
        patch(true, ["builtin:tenant:9471:viewer"]),
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await admin.request(
        config + "/companion-recordings",
        patch(true, ["recording-reviewers"]),
      )
    ).status,
  ).toBe(200);

  const availability = async (app: OpenAPIHono) =>
    (await (await app.request(current)).json<{ data: unknown }>()).data;
  expect(await availability(viewer)).toEqual({
    bookingTenantIds: [],
    pages: true,
    "companion-recordings": false,
  });
  expect(await availability(admin)).toEqual({
    bookingTenantIds: [],
    pages: false,
    "companion-recordings": false,
  });
  expect(await availability(other)).toEqual({
    bookingTenantIds: [9472],
    pages: true,
    "companion-recordings": true,
  });

  await env.DB.prepare(
    "INSERT INTO access_assignments(scope,principal_id,role_id) VALUES ('tenant:9471','viewer','recording-reviewers')",
  ).run();
  expect(await availability(viewer)).toMatchObject({
    "companion-recordings": true,
  });
  await env.DB.prepare(
    "UPDATE access_roles SET enabled=0 WHERE id='recording-reviewers'",
  ).run();
  expect(await availability(viewer)).toMatchObject({
    "companion-recordings": false,
  });
});
