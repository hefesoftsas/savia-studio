import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OpenAPIHono } from "@hono/zod-openapi";
import { authenticationMiddleware } from "../src/auth/middleware";
import {
  IMPERSONATION_COOKIE_NAME,
  isBlockedBetterAuthPathWhileImpersonating,
} from "../src/auth/impersonation";
import { registerIdentityRoutes } from "../src/routes/identity";
import type { AppActor, Authenticator } from "../src/auth/types";
import { seedTenantAgency } from "./tenant-fixtures";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([a], [b]) => a.localeCompare(b));

async function applyMigrations() {
  for (const [, sql] of migrations) {
    for (const statement of sql.split("--> statement-breakpoint")) {
      const normalized = statement
        .replace(/^--.*$/gm, "")
        .replace(/\s+/g, " ")
        .trim();
      if (normalized) await env.DB.exec(normalized);
    }
  }
}

function makeActor(
  id: string,
  email: string,
  displayName: string,
  globalRoles: "platform_admin"[],
  memberships: Array<{ tenantId: number; role: string; isActive?: boolean }>,
): AppActor {
  const now = "2026-12-28T15:00:00.000Z";
  return {
    credential: { kind: "interactive" },
    principal: {
      id,
      issuer: "savia:better-auth",
      subject: id,
      email,
      displayName,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    globalRoles,
    memberships: memberships.map((m, idx) => ({
      id: `${id}-m-${idx}`,
      principalId: id,
      agencyId: m.tenantId,
      tenantId: m.tenantId,
      role: m.role,
      isActive: m.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    })),
  };
}

async function seedUser(actor: AppActor) {
  await env.DB.prepare(
    "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)",
  )
    .bind(
      actor.principal.id,
      actor.principal.issuer,
      actor.principal.subject,
      actor.principal.email,
      actor.principal.displayName,
      actor.principal.createdAt,
      actor.principal.updatedAt,
    )
    .run();
  for (const role of actor.globalRoles) {
    await env.DB.prepare(
      "INSERT INTO identity_global_role(principal_id,role,created_at) VALUES (?,?,?)",
    )
      .bind(actor.principal.id, role, actor.principal.createdAt)
      .run();
  }
  for (const membership of actor.memberships) {
    await env.DB.prepare(
      "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(
        membership.id,
        actor.principal.id,
        membership.tenantId,
        membership.role,
        membership.isActive ? 1 : 0,
        membership.createdAt,
        membership.updatedAt,
      )
      .run();
  }
}

function cookiePair(response: Response): string {
  const cookies = response.headers.getSetCookie?.() ?? [];
  const raw = cookies.find((c) =>
    c.startsWith(`${IMPERSONATION_COOKIE_NAME}=`),
  );
  if (!raw) throw new Error("Missing impersonation cookie");
  return raw.split(";")[0]!;
}

function buildApp(currentActor: () => AppActor) {
  const app = new OpenAPIHono();
  const authenticator: Authenticator = {
    authenticate: async () => currentActor(),
  };
  app.use("*", authenticationMiddleware(env.DB, authenticator));
  registerIdentityRoutes(app, env.DB);
  // Sentinel routes to verify blocked prefixes during impersonation.
  app.post("/v1/account/api-keys", (c) => c.json({ ok: true }, 200));
  app.post("/v1/tenants/101/api-keys", (c) => c.json({ ok: true }, 200));
  app.post("/v1/access-control/roles", (c) => c.json({ ok: true }, 200));
  app.post("/v1/tenants/101/purge", (c) => c.json({ ok: true }, 200));
  return app;
}

describe("user impersonation", () => {
  const platformAdmin = makeActor(
    "imp-platform",
    "platform@test.example",
    "Platform Admin",
    ["platform_admin"],
    [],
  );
  const tenantAdmin = makeActor(
    "imp-tadmin",
    "admin@t101.example",
    "Tenant Admin",
    [],
    [{ tenantId: 101, role: "tenant_admin" }],
  );
  const otherTenantAdmin = makeActor(
    "imp-tadmin2",
    "admin2@t101.example",
    "Second Admin",
    [],
    [{ tenantId: 101, role: "tenant_admin" }],
  );
  const lawyer = makeActor(
    "imp-lawyer",
    "lawyer@t101.example",
    "Abogado Prueba",
    [],
    [{ tenantId: 101, role: "viewer" }],
  );
  const foreignUser = makeActor(
    "imp-foreign",
    "foreign@t102.example",
    "Foreign User",
    [],
    [{ tenantId: 102, role: "viewer" }],
  );

  beforeAll(async () => {
    await applyMigrations();
    await seedTenantAgency(env.DB, 101);
    await seedTenantAgency(env.DB, 102);
  });

  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM identity_impersonation_sessions"),
      env.DB.prepare("DELETE FROM access_audit"),
      env.DB.prepare("DELETE FROM identity_tenant_membership"),
      env.DB.prepare("DELETE FROM identity_global_role"),
      env.DB.prepare("DELETE FROM identity_principal"),
    ]);
    for (const user of [
      platformAdmin,
      tenantAdmin,
      otherTenantAdmin,
      lawyer,
      foreignUser,
    ]) {
      await seedUser(user);
    }
  });

  it("lets a tenant_admin impersonate a viewer with single-tenant scope, audit logs, and blocks sensitive routes", async () => {
    let active = tenantAdmin;
    const app = buildApp(() => active);

    const startRes = await app.request("/v1/identity/impersonation", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetPrincipalId: lawyer.principal.id,
        tenantId: 101,
        reason: "Verificar vista de abogado",
      }),
    });
    expect(startRes.status).toBe(200);
    expect(startRes.headers.get("cache-control")).toBe("no-store");
    expect(startRes.headers.getSetCookie?.().join(";")).toContain(
      "Max-Age=86400",
    );
    const cookie = cookiePair(startRes);
    const startBody = (await startRes.json()) as {
      data: {
        id: string;
        attributes: {
          globalRoles: string[];
          impersonation?: {
            sessionId: string;
            tenantId: number;
            actor: { id: string };
          };
        };
        relationships: {
          memberships: Array<{ relationships: { tenant: { id: string } } }>;
        };
      };
    };
    expect(startBody.data.id).toBe(lawyer.principal.id);
    expect(startBody.data.attributes.globalRoles).toEqual([]);
    expect(startBody.data.attributes.impersonation?.tenantId).toBe(101);
    expect(startBody.data.attributes.impersonation?.actor.id).toBe(
      tenantAdmin.principal.id,
    );
    expect(
      startBody.data.relationships.memberships.map(
        (m) => m.relationships.tenant.id,
      ),
    ).toEqual(["101"]);

    // Subsequent /me request with cookie runs as the lawyer.
    const meRes = await app.request("/v1/identity/me", {
      headers: { cookie },
    });
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as typeof startBody;
    expect(meBody.data.id).toBe(lawyer.principal.id);
    expect(meBody.data.attributes.impersonation?.actor.id).toBe(
      tenantAdmin.principal.id,
    );

    // Chaining and sensitive routes are blocked.
    for (const [method, path] of [
      ["POST", "/v1/identity/impersonation"],
      ["POST", "/v1/account/api-keys"],
      ["POST", "/v1/tenants/101/api-keys"],
      ["POST", "/v1/access-control/roles"],
      ["POST", "/v1/tenants/101/purge"],
      ["POST", "/v1/identity/users"],
    ] as const) {
      const blocked = await app.request(path, {
        method,
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      });
      expect(blocked.status, `${method} ${path}`).toBe(403);
    }

    // Cookie is bound to the starting admin; another principal cannot hijack it.
    active = otherTenantAdmin;
    const hijackRes = await app.request("/v1/identity/me", {
      headers: { cookie },
    });
    expect(hijackRes.status).toBe(401);
    const hijackBody = (await hijackRes.json()) as {
      error: { code: string };
    };
    expect(hijackBody.error.code).toBe("IMPERSONATION_EXPIRED");
    expect(hijackRes.headers.getSetCookie?.().join(";")).toContain("Max-Age=0");

    // Restoring the original admin allows cleanly stopping impersonation.
    active = tenantAdmin;
    const stopRes = await app.request("/v1/identity/impersonation", {
      method: "DELETE",
      headers: { cookie },
    });
    expect(stopRes.status).toBe(200);
    expect(stopRes.headers.getSetCookie?.().join(";")).toContain("Max-Age=0");
    const stopBody = (await stopRes.json()) as typeof startBody;
    expect(stopBody.data.id).toBe(tenantAdmin.principal.id);

    // Stopped cookie fails closed with 401 IMPERSONATION_EXPIRED instead of falling back to admin.
    const afterStop = await app.request("/v1/identity/me", {
      headers: { cookie },
    });
    expect(afterStop.status).toBe(401);

    // Both started and stopped events are audited under tenant:101.
    const audit = await env.DB.prepare(
      "SELECT action, actor_id, target_id, scope FROM access_audit WHERE scope='tenant:101' ORDER BY created_at, action",
    ).all<{
      action: string;
      actor_id: string;
      target_id: string;
      scope: string;
    }>();
    expect(audit.results.map((r) => r.action)).toEqual([
      "impersonation.started",
      "impersonation.stopped",
    ]);
    expect(audit.results[0]).toMatchObject({
      actor_id: tenantAdmin.principal.id,
      target_id: lawyer.principal.id,
      scope: "tenant:101",
    });
  });

  it("enforces who can impersonate whom", async () => {
    let active = tenantAdmin;
    const app = buildApp(() => active);

    const post = (targetPrincipalId: string, tenantId: number) =>
      app.request("/v1/identity/impersonation", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetPrincipalId, tenantId }),
      });

    // tenant_admin cannot impersonate self, another tenant_admin, platform_admin, or another tenant's user.
    expect((await post(tenantAdmin.principal.id, 101)).status).toBe(403);
    expect((await post(otherTenantAdmin.principal.id, 101)).status).toBe(403);
    expect((await post(platformAdmin.principal.id, 101)).status).toBe(403);
    expect((await post(foreignUser.principal.id, 101)).status).toBe(403);
    expect((await post(foreignUser.principal.id, 102)).status).toBe(403);

    // platform_admin can impersonate a tenant_admin in tenant 101, but not another platform_admin.
    active = platformAdmin;
    expect((await post(tenantAdmin.principal.id, 101)).status).toBe(200);
    expect((await post(platformAdmin.principal.id, 101)).status).toBe(403);

    // viewer cannot start impersonation or probe missing user IDs (gets 403, not 404).
    active = lawyer;
    expect((await post("does-not-exist", 101)).status).toBe(403);
  });

  it("expires sessions cleanly and allows DELETE even after expiry", async () => {
    const app = buildApp(() => tenantAdmin);
    const startRes = await app.request("/v1/identity/impersonation", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetPrincipalId: lawyer.principal.id,
        tenantId: 101,
      }),
    });
    const cookie = cookiePair(startRes);
    await env.DB.prepare(
      "UPDATE identity_impersonation_sessions SET expires_at='2020-01-01T00:00:00.000Z'",
    ).run();

    const expiredRes = await app.request("/v1/identity/me", {
      headers: { cookie },
    });
    expect(expiredRes.status).toBe(401);
    expect(
      ((await expiredRes.json()) as { error: { code: string } }).error.code,
    ).toBe("IMPERSONATION_EXPIRED");
    expect(expiredRes.headers.getSetCookie?.().join(";")).toContain(
      "Max-Age=0",
    );

    const stopRes = await app.request("/v1/identity/impersonation", {
      method: "DELETE",
      headers: { cookie },
    });
    expect(stopRes.status).toBe(200);
  });

  it("identifies blocked Better Auth mutation paths while impersonating", () => {
    expect(
      isBlockedBetterAuthPathWhileImpersonating(
        "POST",
        "/api/auth/change-password",
      ),
    ).toBe(true);
    expect(
      isBlockedBetterAuthPathWhileImpersonating(
        "POST",
        "/api/auth/two-factor/disable",
      ),
    ).toBe(true);
    expect(
      isBlockedBetterAuthPathWhileImpersonating(
        "POST",
        "/api/auth/revoke-sessions",
      ),
    ).toBe(true);
    expect(
      isBlockedBetterAuthPathWhileImpersonating("GET", "/api/auth/get-session"),
    ).toBe(false);
  });
});
