import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Authenticator } from "../src/auth/types";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, sql]) => sql);

async function applyMigrations() {
  for (const migration of migrations) {
    for (const statement of migration
      .split("--> statement-breakpoint")
      .map((value) =>
        value
          .replace(/^--.*$/gm, "")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter(Boolean)) {
      await env.DB.exec(statement);
    }
  }
}

function appFor(principalId: string, platformAdmin = false) {
  const authenticator: Authenticator = {
    async authenticate() {
      return {
        principal: {
          id: principalId,
          issuer: "savia:test",
          subject: principalId,
          email: `${principalId}@savia.test`,
          displayName: principalId,
          isActive: true,
          createdAt: "2026-09-05T00:00:00.000Z",
          updatedAt: "2026-09-05T00:00:00.000Z",
        },
        globalRoles: platformAdmin ? ["platform_admin"] : [],
        memberships: [],
      };
    },
  };
  return createApp(env.DB, undefined, undefined, authenticator);
}

const path =
  "https://savia.test/v1/tenants/73101/user-preferences/dashboard-layout";
const layout = {
  version: 1,
  boards: [
    {
      id: "96b0d0a8-8273-4813-9cb2-9a341c24d805",
      title: "Sales",
      favorite: true,
      widgets: [],
    },
  ],
};

describe("tenant dashboard layout preferences", () => {
  beforeAll(applyMigrations);

  beforeEach(async () => {
    await env.DB.exec(
      "DELETE FROM user_dashboard_layouts; DELETE FROM identity_tenant_membership WHERE principal_id IN ('dashboard-a','dashboard-b','dashboard-admin'); DELETE FROM identity_principal WHERE id IN ('dashboard-a','dashboard-b','dashboard-admin'); DELETE FROM tenants WHERE id=73101",
    );
    await env.DB.prepare(
      "INSERT INTO tenants (id,id_slug,name,is_active,created_at,updated_at,kind) VALUES (73101,'dashboard-layout-test','Dashboard layout test',1,'2026-09-05T00:00:00.000Z','2026-09-05T00:00:00.000Z','commercial')",
    ).run();
    for (const id of ["dashboard-a", "dashboard-b", "dashboard-admin"]) {
      await env.DB.prepare(
        "INSERT INTO identity_principal (id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES (?,'savia:test',?,?,?,1,'2026-09-05T00:00:00.000Z','2026-09-05T00:00:00.000Z')",
      )
        .bind(id, id, `${id}@savia.test`, id)
        .run();
    }
    for (const id of ["dashboard-a", "dashboard-b"]) {
      await env.DB.prepare(
        "INSERT INTO identity_tenant_membership (id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES (?, ?, 73101, 'viewer', 1, '2026-09-05T00:00:00.000Z', '2026-09-05T00:00:00.000Z')",
      )
        .bind(`membership-${id}`, id)
        .run();
    }
  });

  it("isolates layouts by principal and supports a platform admin", async () => {
    const owner = appFor("dashboard-a");
    const other = appFor("dashboard-b");
    const admin = appFor("dashboard-admin", true);
    const denied = await admin.request(path);
    expect(denied.status).toBe(200);
    const saved = await owner.request(path, {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": '"0"' },
      body: JSON.stringify(layout),
    });
    expect(saved.status).toBe(200);
    expect(saved.headers.get("etag")).toBe('"1"');
    expect(await saved.json()).toMatchObject({ data: layout, revision: 1 });
    const privateRead = await other.request(path);
    expect(privateRead.status).toBe(200);
    expect(await privateRead.json()).toMatchObject({
      data: { version: 1, boards: [] },
      revision: 0,
    });
  });

  it("rejects stale revisions and users without tenant access", async () => {
    const owner = appFor("dashboard-a");
    const outsider = appFor("dashboard-admin");
    const first = await owner.request(path, {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": '"0"' },
      body: JSON.stringify(layout),
    });
    expect(first.status).toBe(200);
    const stale = await owner.request(path, {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": '"0"' },
      body: JSON.stringify(layout),
    });
    expect(stale.status).toBe(412);
    expect((await outsider.request(path)).status).toBe(403);
  });
});
