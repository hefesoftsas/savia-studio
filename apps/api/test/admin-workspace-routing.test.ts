import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { createApiShell } from "../src/api-shell";
import type { OAuthResourceAuthenticator } from "../src/auth/oauth-resource";
import { publicAuthUrls } from "../src/public-origin";
import { registerIdentityRoutes } from "../src/routes/identity";

const canonical = "https://savia-preview.hefesoft.com";
const target = "https://alpha.savia-preview.hefesoft.com";
const other = "https://beta.savia-preview.hefesoft.com";
const ownerId = "routing-platform";
const targetId = "routing-target";
const now = "2026-12-28T00:00:00.000Z";
const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([a], [b]) => a.localeCompare(b));

function cookiePair(response: Response, prefix: string): string {
  const cookie = response.headers
    .getSetCookie()
    .find((entry) => entry.startsWith(prefix) && !entry.includes("Max-Age=0"));
  if (!cookie) throw new Error("Expected a live session cookie");
  return cookie.split(";")[0]!;
}

async function seedPrincipal(id: string, tenantId: number, platform = false) {
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES (?,'savia:better-auth',?,?,?,1,?,?)",
    ).bind(id, id, id + "@example.test", id, now, now),
    env.DB.prepare(
      "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES (?,?,?,?,1,?,?)",
    ).bind(
      id + "-membership",
      id,
      tenantId,
      platform ? "tenant_admin" : "viewer",
      now,
      now,
    ),
    ...(platform
      ? [
          env.DB.prepare(
            "INSERT INTO identity_global_role(principal_id,role,created_at) VALUES (?,'platform_admin',?)",
          ).bind(id, now),
        ]
      : []),
  ]);
}

describe("admin workspace routing", () => {
  beforeAll(async () => {
    for (const [, sql] of migrations) {
      for (const statement of sql.split("--> statement-breakpoint")) {
        const normalized = statement
          .replace(/^--.*$/gm, "")
          .replace(/\s+/g, " ")
          .trim();
        if (normalized) await env.DB.exec(normalized);
      }
    }
    for (const [id, slug, kind] of [
      [0, "savia-platform", "platform"],
      [721, "alpha", "commercial"],
      [722, "beta", "commercial"],
    ] as const) {
      await env.DB.prepare(
        "INSERT OR IGNORE INTO tenants(id,id_slug,name,kind,is_active,created_at,updated_at) VALUES (?,?,?,?,1,?,?)",
      )
        .bind(id, slug, slug, kind, now, now)
        .run();
    }
    await seedPrincipal(ownerId, 0, true);
    await seedPrincipal(targetId, 721);
  });

  it("binds login and impersonation refreshes to the verified workspace", async () => {
    let sequence = 0;
    const authService = {
      async fetch(request: Request) {
        const path = new URL(request.url).pathname;
        if (path === "/_internal/oauth/admin-client") {
          return Response.json({
            clientId: "routing-client",
            redirectUri: canonical + "/auth/callback",
            resource: canonical,
            scopes: ["openid", "savia.api.read", "savia.api.write"],
          });
        }
        if (path === "/api/auth/oauth2/authorize") {
          return Response.json({
            redirect: true,
            url:
              "/api/auth/login?" + new URL(request.url).searchParams.toString(),
          });
        }
        if (path === "/api/auth/oauth2/token") {
          const form = await request.formData();
          if (
            !["authorization_code", "refresh_token"].includes(
              String(form.get("grant_type")),
            )
          )
            throw new Error("Unexpected grant type");
          sequence++;
          return Response.json({
            access_token: "test.access." + sequence,
            refresh_token: "test-refresh-" + sequence,
            token_type: "Bearer",
            expires_in: 300,
            scope: "openid savia.api.read savia.api.write",
          });
        }
        return new Response(null, { status: 404 });
      },
    };
    // Keep the real bearer authentication, directory lookup and MFA checks.
    // Only the issuer's grant exchange and token verification are simulated.
    const oauthResource: OAuthResourceAuthenticator = {
      configuration: { issuer: canonical, resource: canonical },
      async authenticate(request) {
        if (
          !/^Bearer test\.access\.\d+$/.test(
            request.headers.get("authorization") ?? "",
          )
        )
          throw new Error("Unexpected test credential");
        return {
          subject: ownerId,
          displayName: ownerId,
          email: ownerId + "@example.test",
          roles: ["admin"],
          scopes: new Set(["savia.api.read", "savia.api.write"]),
          twoFactorEnabled: true,
          sessionCreatedAt: Date.now(),
        };
      },
    };
    const app = createApiShell(
      env.DB,
      undefined,
      authService,
      oauthResource,
      publicAuthUrls(canonical),
    );
    registerIdentityRoutes(
      app,
      env.DB,
      undefined,
      undefined,
      undefined,
      canonical.slice("https://".length),
    );

    const authorization = await app.request(
      target +
        "/api/auth/admin/authorize?return_to=" +
        encodeURIComponent(target),
    );
    expect(authorization.status).toBe(302);
    const state = new URL(
      authorization.headers.get("location")!,
    ).searchParams.get("state");
    const callback = await app.request(canonical + "/api/auth/admin/callback", {
      method: "POST",
      headers: { origin: canonical, "content-type": "application/json" },
      body: JSON.stringify({ code: "test-code", state }),
    });
    expect(callback.status).toBe(200);
    const login = (await callback.json()) as {
      access_token: string;
      returnOrigin?: string;
    };
    expect(login.returnOrigin).toBeUndefined();
    const initialRefresh = cookiePair(callback, "savia.admin_refresh_token");
    const me = (origin: string, cookies = "", token = login.access_token) =>
      app.request(origin + "/v1/identity/me", {
        headers: { authorization: "Bearer " + token, cookie: cookies },
      });
    const misplaced = await me(target);
    expect(misplaced.status).toBe(403);
    expect(await misplaced.json()).toMatchObject({
      error: { code: "TENANT_HOST_MISMATCH" },
      expectedHost: new URL(canonical).hostname,
    });
    expect((await me(canonical)).status).toBe(200);

    const start = await app.request(canonical + "/v1/identity/impersonation", {
      method: "POST",
      headers: {
        authorization: "Bearer " + login.access_token,
        "content-type": "application/json",
      },
      body: JSON.stringify({ targetPrincipalId: targetId, tenantId: 721 }),
    });
    expect(start.status).toBe(200);
    const impersonation = cookiePair(start, "savia.impersonation=");
    const refreshAt = (origin: string, cookies: string) =>
      app.request(origin + "/api/auth/admin/refresh", {
        method: "POST",
        headers: { origin, cookie: cookies },
      });
    const moved = await refreshAt(
      canonical,
      initialRefresh + "; " + impersonation,
    );
    expect(moved.status).toBe(403);
    const moveBody = (await moved.json()) as {
      error: { code: string };
      expectedHost: string;
      access_token?: string;
    };
    expect(moveBody.error.code).toBe("TENANT_HOST_MISMATCH");
    expect(moveBody.expectedHost).toBe(new URL(target).hostname);
    expect(Boolean(moveBody.access_token)).toBe(false);
    const targetRefresh = cookiePair(moved, "savia.admin_refresh_token");
    const refreshed = await refreshAt(
      target,
      targetRefresh + "; " + impersonation,
    );
    expect(refreshed.status).toBe(200);
    const { access_token: targetToken } = (await refreshed.json()) as {
      access_token: string;
    };
    const active = await me(target, impersonation, targetToken);
    expect(active.status).toBe(200);
    expect(await active.json()).toMatchObject({
      data: { id: targetId, attributes: { impersonation: { tenantId: 721 } } },
    });
    expect((await me(canonical, impersonation, targetToken)).status).toBe(403);
    expect((await me(other, impersonation, targetToken)).status).toBe(403);

    const stop = await app.request(target + "/v1/identity/impersonation", {
      method: "DELETE",
      headers: {
        authorization: "Bearer " + targetToken,
        cookie: impersonation,
      },
    });
    expect(stop.status).toBe(200);
    const afterStop = await refreshAt(
      target,
      cookiePair(refreshed, "savia.admin_refresh_token"),
    );
    expect(afterStop.status).toBe(403);
    expect(await afterStop.json()).toMatchObject({
      error: { code: "TENANT_HOST_MISMATCH" },
      expectedHost: new URL(canonical).hostname,
    });
    const restored = await refreshAt(
      canonical,
      cookiePair(afterStop, "savia.admin_refresh_token"),
    );
    expect(restored.status).toBe(200);
    const { access_token: restoredToken } = (await restored.json()) as {
      access_token: string;
    };
    const restoredIdentity = await me(canonical, "", restoredToken);
    expect(await restoredIdentity.json()).toMatchObject({
      data: { id: ownerId },
    });

    const restarted = await app.request(
      canonical + "/v1/identity/impersonation",
      {
        method: "POST",
        headers: {
          authorization: "Bearer " + restoredToken,
          "content-type": "application/json",
        },
        body: JSON.stringify({ targetPrincipalId: targetId, tenantId: 721 }),
      },
    );
    expect(restarted.status).toBe(200);
    const nextImpersonation = cookiePair(restarted, "savia.impersonation=");
    const retargeted = await refreshAt(
      canonical,
      cookiePair(restored, "savia.admin_refresh_token") +
        "; " +
        nextImpersonation,
    );
    expect(retargeted.status).toBe(403);
    const transferredCookie = cookiePair(
      retargeted,
      "savia.admin_refresh_token",
    );
    await env.DB.prepare(
      "UPDATE identity_tenant_membership SET tenant_id=722 WHERE principal_id=?",
    )
      .bind(targetId)
      .run();
    const revoked = await refreshAt(
      target,
      transferredCookie + "; " + nextImpersonation,
    );
    expect(revoked.status).toBe(401);
    const revokedBody = (await revoked.json()) as {
      error: { code: string };
      access_token?: string;
    };
    expect(revokedBody.error.code).toBe("IMPERSONATION_EXPIRED");
    expect(Boolean(revokedBody.access_token)).toBe(false);
  });
});
