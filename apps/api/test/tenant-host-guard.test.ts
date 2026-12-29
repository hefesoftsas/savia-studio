import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agencyAdministratorAuthenticator,
  agencyMemberAuthenticator,
  platformAdministratorAuthenticator,
} from "./auth-fixtures";
import { publicAuthUrls } from "../src/public-origin";
import { createTestApp } from "./test-app";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([a], [b]) => a.localeCompare(b));

beforeAll(async () => {
  for (const [, sql] of migrations) {
    for (const statement of sql
      .split("--> statement-breakpoint")
      .map((entry) =>
        entry
          .replace(/^--.*$/gm, "")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter(Boolean)) {
      await env.DB.exec(statement);
    }
  }
});

beforeEach(async () => {
  // These fixtures recreate tenant IDs; clear their scoped ACL state as well.
  await env.DB.exec("DELETE FROM access_roles WHERE scope LIKE 'tenant:%'");
  await env.DB.exec("DELETE FROM access_revisions WHERE scope LIKE 'tenant:%'");
  await env.DB.exec("DELETE FROM tenants");
  await env.DB.exec(
    "INSERT INTO tenants (id, id_slug, name, is_active, kind, created_at, updated_at) VALUES (101, 'example-organization', 'Sample Company', 1, 'commercial', '2026-09-09', '2026-09-09'), (202, 'other-agency', 'Other Agency', 1, 'commercial', '2026-09-09', '2026-09-09')",
  );
});

describe("tenantHostGuard", () => {
  it("scopes platform WhatsApp requests to the selected commercial workspace", async () => {
    const app = createTestApp({ auth: platformAdministratorAuthenticator() });
    const headers = { "x-savia-tenant-slug": "example-organization" };
    for (const resource of ["connections", "assistant"]) {
      const url = `http://127.0.0.1:8787/v1/whatsapp/${resource}`;
      expect(
        (await app.request(url + "?agencyId=101", { headers })).status,
      ).toBe(200);
      expect(
        (await app.request(url + "?agencyId=202", { headers })).status,
      ).toBe(403);
      expect((await app.request(url + "?agencyId=101")).status).toBe(
        resource === "assistant" ? 200 : 403,
      );
    }
    const createSession = (agencyId: number) =>
      app.request(
        "http://127.0.0.1:8787/v1/whatsapp/connections/connect-session",
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ agencyId }),
        },
      );
    expect((await createSession(101)).status).toBe(503);
    expect((await createSession(202)).status).toBe(403);
  });

  it("allows access when the host matches the actor's commercial tenant slug", async () => {
    const app = createTestApp({
      auth: agencyMemberAuthenticator(), // membership is tenant 101 ('example-organization')
    });

    const response = await app.request(
      "https://example-organization.savia.hefesoft.com/v1/identity/me",
    );
    expect(response.status).toBe(200);
  });

  it.each([
    [
      "other-agency.savia.hefesoft.com",
      { "x-savia-tenant-slug": "example-organization" },
    ],
    [
      "example-organization.savia.hefesoft.com",
      { "x-savia-tenant-slug": "other-agency" },
    ],
    [
      "example-organization.savia.hefesoft.com",
      { "x-savia-tenant-slug": "invalid_label" },
    ],
    [
      "example-organization.savia.hefesoft.com",
      { origin: "https://other-agency.savia.hefesoft.com" },
    ],
    [
      "example-organization.savia.hefesoft.com",
      { origin: "https://example-organization.savia-preview.hefesoft.com" },
    ],
    [
      "savia.hefesoft.com",
      { origin: "https://other-agency.savia.hefesoft.com" },
    ],
    ["nested.example-organization.savia.hefesoft.com", {}],
    ["admin.savia.hefesoft.com", {}],
  ] as const)(
    "refuses invalid or conflicting member context on %s with %o",
    async (host, headers) => {
      const app = createTestApp({ auth: agencyMemberAuthenticator() });
      const response = await app.request(
        "https://" + host + "/v1/identity/me",
        { headers },
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        error: { code: "TENANT_HOST_MISMATCH" },
      });
    },
  );

  it.each(["savia-preview.hefesoft.com", "portal.example.test"])(
    "uses the same verified membership for direct and separate API origins on %s",
    async (domain) => {
      const origin = "https://example-organization." + domain;
      const app = createTestApp({
        auth: agencyMemberAuthenticator(),
        oauthUrls: publicAuthUrls("https://" + domain),
      });
      for (const host of [origin, "https://" + domain]) {
        const response = await app.request(host + "/v1/tenants/current", {
          headers: { origin },
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
          data: { id: 101, slug: "example-organization", isDedicated: true },
        });
      }
      const wrong = await app.request(
        "https://other-agency." + domain + "/v1/identity/me",
      );
      expect(wrong.status).toBe(403);
      expect(await wrong.json()).toMatchObject({
        expectedHost: new URL(origin).hostname,
        canonicalHost: domain,
      });
    },
  );

  it("blocks access with 403 TENANT_HOST_MISMATCH when accessing another tenant's subdomain", async () => {
    const app = createTestApp({
      auth: agencyMemberAuthenticator(), // membership is tenant 101 ('example-organization')
    });

    const response = await app.request(
      "https://other-agency.savia.hefesoft.com/v1/identity/me",
    );
    expect(response.status).toBe(403);
    const body = (await response.json()) as {
      error: { code: string };
      expectedHost?: string;
    };
    expect(body.error.code).toBe("TENANT_HOST_MISMATCH");
    expect(body.expectedHost).toBe("example-organization.savia.hefesoft.com");
  });

  it("blocks access with 403 when tenant slug is passed via x-savia-tenant-slug header", async () => {
    const app = createTestApp({
      auth: agencyMemberAuthenticator(),
    });

    const response = await app.request("http://127.0.0.1:8787/v1/identity/me", {
      headers: {
        "x-savia-tenant-slug": "other-agency",
      },
    });
    expect(response.status).toBe(403);
    const body = (await response.json()) as {
      error: { code: string };
      expectedHost?: string;
    };
    expect(body.error.code).toBe("TENANT_HOST_MISMATCH");
    expect(body.expectedHost).toBe("example-organization.savia.hefesoft.com");
  });

  it("rejects conflicting host and tenant header for recording-scoped OAuth users even when they belong to both", async () => {
    const member = agencyMemberAuthenticator();
    const app = createTestApp({
      auth: {
        async authenticate(request, database) {
          const actor = await member.authenticate(request, database);
          return {
            ...actor,
            credential: { kind: "oauth" as const, scopes: ["recordings:read"] },
            memberships: [
              ...actor.memberships,
              {
                id: "second-membership",
                principalId: actor.principal.id,
                tenantId: 202,
                agencyId: 202,
                role: "viewer",
                isActive: true,
                createdAt: "2026-01-01",
                updatedAt: "2026-01-01",
              },
            ],
          };
        },
      },
    });

    const response = await app.request(
      "https://other-agency.savia.hefesoft.com/v1/identity/me",
      { headers: { "x-savia-tenant-slug": "example-organization" } },
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "TENANT_HOST_MISMATCH" },
    });
  });

  it("keeps platform administrators on the platform until they impersonate a member", async () => {
    const app = createTestApp({
      auth: platformAdministratorAuthenticator(),
    });

    const response = await app.request(
      "https://other-agency.savia.hefesoft.com/v1/identity/me",
    );
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      error: { code: "TENANT_HOST_MISMATCH" },
      expectedHost: "savia.hefesoft.com",
    });
  });

  it("limits workspace and organization catalogs to the member's active tenant", async () => {
    const app = createTestApp({ auth: agencyMemberAuthenticator() });
    const origin = "https://example-organization.savia.hefesoft.com";
    const workspaces = await app.request(`${origin}/v1/tenant-workspaces`);
    expect(workspaces.status).toBe(200);
    expect(
      (await workspaces.json<{ data: { tenantId: number }[] }>()).data.map(
        ({ tenantId }) => tenantId,
      ),
    ).toEqual([101]);
    const tenants = await app.request(`${origin}/v1/tenants`);
    expect(tenants.status).toBe(200);
    expect(
      (await tenants.json<{ data: { id: number }[] }>()).data.map(
        ({ id }) => id,
      ),
    ).toEqual([101]);
  });

  it.each([
    "/v1/tenants/202/booking",
    "/v1/studio/%32%30%32/api/objects",
    "/v1/tenants/2.02e2",
    "/api/tenants/202/quote-links",
    "/v1/dynamic-crm/202/api/objects",
    "/v1/workspace-options?tenantId=202",
    "/v1/savia-request/api/flows?tenant=tenant%3A202",
    "/v1/request-pages/openapi.json?tenantId=202",
    "/v1/access-control/effective?scope=tenant%3A202",
    "/v1/realtime/subscribe?room=tenant%3A202&ticket=fixture",
  ])("denies a conflicting workspace selection through %s", async (path) => {
    const app = createTestApp({ auth: agencyAdministratorAuthenticator() });
    const response = await app.request(
      `https://example-organization.savia.hefesoft.com${path}`,
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "AUTHORIZATION_FORBIDDEN" },
    });
  });

  it("denies conflicting forwarded tenant headers for a platform administrator", async () => {
    const app = createTestApp({ auth: platformAdministratorAuthenticator() });
    const response = await app.request(
      "https://example-organization.savia.hefesoft.com/v1/identity/me",
      {
        headers: { "x-savia-tenant-slug": "other-agency" },
      },
    );
    expect(response.status).toBe(403);
  });

  it("passes the verified tenant to Savia Request flows and stored results", async () => {
    const fetch = vi.fn((request: Request) => {
      const pathname = new URL(request.url).pathname;
      if (pathname === "/api/flows") return Response.json([]);
      return new Response(null, { status: 404 });
    });
    const app = createTestApp({
      auth: platformAdministratorAuthenticator(),
      saviaRequestService: { fetch },
    });
    // A single-origin installation can still forward a scoped workspace.
    const origin = "http://127.0.0.1:8787";
    const init = { headers: { "x-savia-tenant-slug": "example-organization" } };
    const resultPath =
      "/v1/request-results/flows/example/runs/f7a692c5-edba-4ec0-8130-a181f96f2b0e";
    expect(
      (await app.request(`${origin}/v1/savia-request/api/flows`, init)).status,
    ).toBe(200);
    expect((await app.request(origin + resultPath, init)).status).toBe(404);
    expect(
      fetch.mock.calls.map(([request]) =>
        request.headers.get("x-savia-tenant"),
      ),
    ).toEqual(["tenant:101", "tenant:101"]);
    expect(
      (await app.request(`${origin}${resultPath}?tenant=tenant:202`, init))
        .status,
    ).toBe(403);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("uses the Studio tenant for the Savia Request catalog on the platform console", async () => {
    const fetch = vi.fn((_request: Request) => Response.json({ paths: {} }));
    const app = createTestApp({
      auth: platformAdministratorAuthenticator(),
      saviaRequestService: { fetch },
    });
    const path = "/v1/request-pages/openapi.json";
    expect((await app.request(`${path}?tenantId=101`)).status).toBe(200);
    expect(fetch.mock.calls[0]?.[0].headers.get("x-savia-tenant")).toBe(
      "tenant:101",
    );
    expect((await app.request(`${path}?tenantId=303`)).status).toBe(404);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "/v1/request-pages/runs",
      "POST",
      {
        id: "f7a692c5-edba-4ec0-8130-a181f96f2b0e",
        pageName: "example",
        actionId: "example",
        mode: "mock",
        values: {},
        tenantId: 202,
      },
    ],
    [
      "/v1/whatsapp/assistant",
      "PUT",
      {
        agencyId: 202,
        employeeId: "example",
        enabled: false,
        allowedContacts: [],
      },
    ],
  ] as const)(
    "denies another tenant in the request body for %s",
    async (path, method, body) => {
      const app = createTestApp({ auth: agencyAdministratorAuthenticator() });
      const response = await app.request(
        `https://example-organization.savia.hefesoft.com${path}`,
        {
          method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      expect(response.status).toBe(403);
    },
  );

  it("never lets a URL choose between conflicting active memberships", async () => {
    const member = agencyMemberAuthenticator();
    const app = createTestApp({
      auth: {
        async authenticate(request, database) {
          const actor = await member.authenticate(request, database);
          return {
            ...actor,
            memberships: [
              ...actor.memberships,
              {
                ...actor.memberships[0],
                id: "second",
                agencyId: 202,
                tenantId: 202,
              },
            ],
          };
        },
      },
    });
    for (const prefix of ["", "example-organization.", "other-agency."]) {
      const response = await app.request(
        `https://${prefix}savia.hefesoft.com/v1/identity/me`,
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        error: { code: "TENANT_HOST_MISMATCH", message: expect.any(String) },
      });
    }
  });

  it("closes the workspace when its tenant is inactive", async () => {
    await env.DB.prepare("UPDATE tenants SET is_active=0 WHERE id=?")
      .bind(101)
      .run();
    const app = createTestApp({ auth: agencyMemberAuthenticator() });
    const response = await app.request(
      "https://example-organization.savia.hefesoft.com/v1/tenant-workspaces",
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: { code: "TENANT_HOST_MISMATCH", message: expect.any(String) },
    });
  });

  it("returns the assigned tenant when a member signs in at the canonical host", async () => {
    const app = createTestApp({
      auth: agencyMemberAuthenticator(),
    });

    const response = await app.request(
      "https://savia.hefesoft.com/v1/identity/me",
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "TENANT_HOST_MISMATCH" },
      expectedHost: "example-organization.savia.hefesoft.com",
    });
  });
});

describe("notification workspace host", () => {
  const canonicalHost = "savia-preview.hefesoft.com";
  const ownHost = `example-organization.${canonicalHost}`;
  const oauthUrls = publicAuthUrls(`https://${canonicalHost}`);

  it.each([
    {
      endpoint: "inbox",
      url: `https://other-agency.${canonicalHost}/api/notifications`,
      init: undefined,
    },
    {
      endpoint: "unread count through the gateway",
      url: `https://${canonicalHost}/api/notifications/count?filter=unread`,
      init: { headers: { "x-savia-tenant-slug": "other-agency" } },
    },
    {
      endpoint: "mark all as read",
      url: `https://other-agency.${canonicalHost}/api/notifications/read-all`,
      init: { method: "POST" },
    },
  ])("uses the standard host check for $endpoint", async ({ url, init }) => {
    const app = createTestApp({ auth: agencyMemberAuthenticator(), oauthUrls });
    const response = await app.request(url, init, { DB: env.DB });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "TENANT_HOST_MISMATCH" },
      expectedHost: ownHost,
    });
  });

  it.each([
    { location: "the member's workspace", host: ownHost, init: undefined },
    {
      location: "the member's workspace through the gateway",
      host: canonicalHost,
      init: { headers: { "x-savia-tenant-slug": "example-organization" } },
    },
  ])("keeps the inbox available on $location", async ({ host, init }) => {
    const app = createTestApp({ auth: agencyMemberAuthenticator(), oauthUrls });
    const response = await app.request(
      `https://${host}/api/notifications`,
      init,
      { DB: env.DB },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { items: [] } });
  });

  it("does not expose platform administrator notifications on dedicated hosts", async () => {
    const app = createTestApp({
      auth: platformAdministratorAuthenticator(),
      oauthUrls,
    });
    const response = await app.request(
      `https://other-agency.${canonicalHost}/api/notifications/count`,
      undefined,
      { DB: env.DB },
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "TENANT_HOST_MISMATCH" },
      expectedHost: canonicalHost,
    });
  });
});

describe("GET /v1/tenants/current", () => {
  it("returns canonical platform info when requesting canonical host", async () => {
    const app = createTestApp({
      auth: platformAdministratorAuthenticator(),
    });

    const response = await app.request(
      "https://savia.hefesoft.com/v1/tenants/current",
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Record<string, unknown> };
    expect(body.data).toEqual({
      isDedicated: false,
      slug: null,
      name: "Savia",
      kind: "platform",
      id: null,
    });
  });

  it("returns tenant info when requesting a tenant subdomain", async () => {
    const app = createTestApp({
      auth: agencyMemberAuthenticator(),
    });

    const response = await app.request(
      "https://example-organization.savia.hefesoft.com/v1/tenants/current",
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Record<string, unknown> };
    expect(body.data).toEqual({
      isDedicated: true,
      slug: "example-organization",
      name: "Sample Company",
      kind: "commercial",
      id: 101,
    });
  });

  it("does not let an administrator enumerate unknown tenant hosts", async () => {
    const app = createTestApp({
      auth: platformAdministratorAuthenticator(),
    });

    const response = await app.request(
      "https://non-existent.savia.hefesoft.com/v1/tenants/current",
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      expectedHost: "savia.hefesoft.com",
    });
  });
});

it("returns the member's canonical URL for both own and foreign legacy aliases", async () => {
  await env.DB.prepare(
    "INSERT INTO tenant_slug_aliases(slug,tenant_id) VALUES(?,?)",
  )
    .bind("legacy-example", 101)
    .run();
  await env.DB.prepare(
    "INSERT INTO tenant_slug_aliases(slug,tenant_id) VALUES(?,?)",
  )
    .bind("legacy-other", 202)
    .run();
  const app = createTestApp({ auth: agencyMemberAuthenticator() });
  const own = await app.request(
    "https://legacy-example.savia-preview.hefesoft.com/v1/identity/me",
  );
  expect(own.status).toBe(403);
  expect(await own.json()).toMatchObject({
    expectedHost: "example-organization.savia-preview.hefesoft.com",
  });
  const other = await app.request(
    "https://legacy-other.savia-preview.hefesoft.com/v1/identity/me",
  );
  expect(other.status).toBe(403);
});

it("rejects a key on a foreign hostname even with its own tenant header", async () => {
  const base = platformAdministratorAuthenticator();
  const app = createTestApp({
    auth: {
      async authenticate(r, d) {
        return {
          ...(await base.authenticate(r, d)),
          credential: {
            kind: "personal-api-key" as const,
            keyId: "key",
            tenantId: 101,
            scopes: ["recordings:read" as const],
          },
        };
      },
    },
  });
  const response = await app.request(
    "https://other-agency.savia.hefesoft.com/v1/identity/me",
    { headers: { "x-savia-tenant-slug": "example-organization" } },
  );
  expect(response.status).toBe(403);
});
