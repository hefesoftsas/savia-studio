import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestApp } from "./test-app";
import {
  agencyAdministratorAuthenticator,
  agencyMemberAuthenticator,
  platformAdministratorAuthenticator,
} from "./auth-fixtures";
import type { SaviaRequestService } from "../src/routes/savia-request";
import { seedTenantAgency } from "./tenant-fixtures";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, sql]) => sql);

beforeAll(async () => {
  for (const sql of migrations)
    for (const statement of sql
      .split("--> statement-breakpoint")
      .map((s) =>
        s
          .replace(/^--.*$/gm, "")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter(Boolean))
      await env.DB.exec(statement);
  await seedTenantAgency(env.DB, 101);
  await seedTenantAgency(env.DB, 999);
});

function appFor(
  auth: Parameters<typeof createTestApp>[0]["auth"],
  service?: SaviaRequestService,
) {
  return createTestApp({ auth, saviaRequestService: service });
}

describe("Savia request tenant scope", () => {
  it("limits platform workspace data to local platform administrators", async () => {
    const path = "/v1/savia-request/api/flows?tenant=tenant%3A0";
    const local = {
      SAVIA_API_RESOURCE: "http://127.0.0.1:8787",
      SAVIA_OAUTH_ISSUER: "http://localhost:8788",
    };
    const fetcher = vi.fn((request: Request) => {
      expect(request.headers.get("x-savia-tenant")).toBe("tenant:0");
      return Response.json([]);
    });
    const admin = appFor(platformAdministratorAuthenticator(), {
      fetch: fetcher,
    });
    const member = appFor(agencyAdministratorAuthenticator(), {
      fetch: fetcher,
    });
    expect((await admin.request(path)).status).toBe(400);
    expect((await member.request(path, {}, local)).status).toBe(403);
    expect((await admin.request(path, {}, local)).status).toBe(200);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("lets a tenant admin read its own scope and forwards the tenant header", async () => {
    const before = Date.now();
    const fetcher = vi.fn(async (request: Request) => {
      expect(request.headers.get("x-savia-tenant")).toBe("tenant:101");
      expect(request.headers.get("x-savia-actor")).toBe(
        "test-agency-administrator",
      );
      expect(request.url).toBe(
        "https://savia-request.internal/api/flows?tenant=tenant%3A101",
      );
      const startedAt = request.headers.get("x-savia-request-started-at");
      expect(Number(startedAt)).toBeGreaterThanOrEqual(before);
      expect(Number(startedAt)).toBeLessThanOrEqual(Date.now());
      return Response.json([]);
    });
    const response = await appFor(agencyAdministratorAuthenticator(), {
      fetch: fetcher,
    }).request("/v1/savia-request/api/flows?tenant=tenant%3A101", {
      headers: { "x-savia-request-started-at": "9999999999999" },
    });
    expect(response.status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("denies cross-tenant access and keeps the legacy platform boundary", async () => {
    const fetcher = vi.fn(() => Response.json([]));
    const app = appFor(agencyAdministratorAuthenticator(), { fetch: fetcher });
    expect(
      (await app.request("/v1/savia-request/api/flows?tenant=tenant%3A999"))
        .status,
    ).toBe(403);
    expect((await app.request("/v1/savia-request/api/flows")).status).toBe(403);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("allows members to execute runs but restricts editor mutations to admins", async () => {
    const fetcher = vi.fn(() => Response.json({ ok: true }));
    const memberApp = appFor(agencyMemberAuthenticator(), { fetch: fetcher });
    expect(
      (
        await memberApp.request(
          "/v1/savia-request/api/flows/demo/runs?tenant=tenant%3A101",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ mode: "mock", input: {} }),
          },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await memberApp.request(
          "/v1/savia-request/api/flows/demo/variables?tenant=tenant%3A101",
          {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify([]),
          },
        )
      ).status,
    ).toBe(403);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("lets platform admins operate in another active tenant scope", async () => {
    const fetcher = vi.fn(async (request: Request) => {
      expect(request.headers.get("x-savia-tenant")).toBe("tenant:999");
      return Response.json({ ok: true });
    });
    const response = await appFor(platformAdministratorAuthenticator(), {
      fetch: fetcher,
    }).request(
      "/v1/savia-request/api/flows/demo/variables?tenant=tenant%3A999",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify([]),
      },
    );
    expect(response.status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(["admin", "%61dmin"])(
    "requires a platform admin for tenant cleanup via the %s route",
    async (segment) => {
      const fetcher = vi.fn(() => Response.json({ tenant: "tenant:101" }));
      const path = `/v1/savia-request/api/${segment}/tenants/tenant:101?tenant=tenant%3A101`;
      const request = {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: "{}",
      };

      const denied = await appFor(agencyAdministratorAuthenticator(), {
        fetch: fetcher,
      }).request(path, request);
      expect(denied.status).toBe(403);
      expect(fetcher).not.toHaveBeenCalled();

      const allowed = await appFor(platformAdministratorAuthenticator(), {
        fetch: fetcher,
      }).request(path, request);
      expect(allowed.status).toBe(200);
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it("blocks access even for platform admins when a workspace is inactive or gone", async () => {
    const id = 998;
    await seedTenantAgency(env.DB, id);
    await env.DB.prepare("UPDATE tenants SET is_active=0 WHERE id=?")
      .bind(id)
      .run();
    const fetcher = vi.fn(() => Response.json([]));
    const app = appFor(platformAdministratorAuthenticator(), {
      fetch: fetcher,
    });
    const path = `/v1/savia-request/api/folders?tenant=tenant%3A${id}`;

    expect((await app.request(path)).status).toBe(404);
    await env.DB.prepare("DELETE FROM tenants WHERE id=?").bind(id).run();
    const response = await app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "Late" }),
    });
    expect(response.status).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects invalid tenant ids", async () => {
    const fetcher = vi.fn(() => Response.json([]));
    const response = await appFor(platformAdministratorAuthenticator(), {
      fetch: fetcher,
    }).request("/v1/savia-request/api/flows?tenant=tenant%2F..%2Fx");
    expect(response.status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects the reserved platform tenant from the Savia Request proxy", async () => {
    const fetcher = vi.fn(() => Response.json([]));
    const response = await appFor(platformAdministratorAuthenticator(), {
      fetch: fetcher,
    }).request("/v1/savia-request/api/flows?tenant=tenant%3A0");

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: "INVALID_TENANT" },
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("only resolves commercial tenants for positive Savia Request scopes", async () => {
    await env.DB.prepare(
      "UPDATE tenants SET kind='platform' WHERE id=999",
    ).run();
    const fetcher = vi.fn(() => Response.json([]));
    const response = await appFor(platformAdministratorAuthenticator(), {
      fetch: fetcher,
    }).request("/v1/savia-request/api/flows?tenant=tenant%3A999");
    await env.DB.prepare(
      "UPDATE tenants SET kind='commercial' WHERE id=999",
    ).run();

    expect(response.status).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

it("derives connector roles from the active membership and strips client-supplied employee and admin claims", async () => {
  const fetch = vi.fn(async (request: Request) => {
    expect(request.headers.get("x-savia-connector-roles")).toBe('["viewer"]');
    expect(request.headers.has("x-savia-employee")).toBe(false);
    expect(request.headers.has("x-savia-connector-admin")).toBe(false);
    return Response.json({ ok: true });
  });
  const app = appFor(agencyMemberAuthenticator(), { fetch });
  const init = {
    method: "POST",
    body: "{}",
    headers: {
      "content-type": "application/json",
      "x-savia-connector-admin": "1",
      "x-savia-employee": "unauthorized",
      "x-savia-connector-roles": '["admin"]',
    },
  };
  expect(
    (
      await app.request(
        "/v1/savia-request/api/connectors/shared/actions/test?tenant=tenant:101",
        init,
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await app.request(
        "/v1/savia-request/api/connectors/shared?tenant=tenant:101",
        { ...init, method: "PUT" },
      )
    ).status,
  ).toBe(403);
  expect(fetch).toHaveBeenCalledOnce();
});

it("only exposes connector grant choices to administrators in their active tenant", async () => {
  const fetch = vi.fn();
  const url =
    "/v1/savia-request/api/connectors/access-options?tenant=tenant:101";
  expect(
    (await appFor(agencyMemberAuthenticator(), { fetch }).request(url)).status,
  ).toBe(403);
  const response = await appFor(agencyAdministratorAuthenticator(), {
    fetch,
  }).request(url);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ roles: [], employees: [] });
  expect(fetch).not.toHaveBeenCalled();
});

it("checks current execution owner and tenant before granting a workflow connector", async () => {
  const { workflowRequestService } = await import("../src/workflows");
  const { upsertPrincipal } = await import("../src/auth/identity-repository");
  const principal = await upsertPrincipal(env.DB, {
    issuer: "savia:better-auth",
    subject: "workflow-test",
    email: "workflow@test.example",
    displayName: "Workflow",
  });
  await env.DB.prepare(
    "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES('job-admin',?,101,'tenant_admin',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
  )
    .bind(principal.id)
    .run();
  const fetch = vi.fn(async (request: Request) =>
    Response.json({
      owner: request.headers.get("x-savia-actor"),
      admin: request.headers.get("x-savia-connector-admin"),
      job: request.headers.get("x-savia-workflow-execution"),
      input: await request.json(),
    }),
  );
  const service = workflowRequestService(env.DB, { fetch });
  const send = (tenant: string) =>
    service.fetch(
      new Request(
        "https://savia-request.internal/api/connectors/test/actions/lookup",
        {
          method: "POST",
          headers: {
            "x-savia-tenant": tenant,
            "x-savia-actor": principal.id,
            "x-savia-workflow-execution": "job-1",
          },
          body: "{}",
        },
      ),
    );
  expect((await send("tenant:999")).status).toBe(403);
  expect(await (await send("tenant:101")).json()).toEqual({
    owner: principal.id,
    admin: "1",
    job: "job-1",
    input: {},
  });
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET is_active=0 WHERE id='job-admin'",
  ).run();
  expect((await send("tenant:101")).status).toBe(403);
  expect(fetch).toHaveBeenCalledOnce();
});

it("binds connection management to the authenticated tenant and role", async () => {
  const fetch = async (request: Request) =>
    Response.json({
      tenant: request.headers.get("x-savia-tenant"),
      admin: request.headers.get("x-savia-connector-admin"),
    });
  for (const [auth, admin] of [
    [agencyAdministratorAuthenticator(), "1"],
    [agencyMemberAuthenticator(), null],
  ] as const) {
    const res = await appFor(auth, { fetch }).request(
      "/v1/savia-request/api/connections?tenant=tenant:101",
      {
        headers: {
          "x-savia-connector-admin": "1",
          "x-savia-tenant": "tenant:999",
        },
      },
    );
    expect(await res.json()).toEqual({ tenant: "tenant:101", admin });
  }
});
it.each(["savia_request", "savia_request_sync"])(
  "identifies published %s workflows and forms in the connector tenant",
  async (nodeType) => {
    const type = nodeType.replaceAll("_", "-");
    for (const tenant of ["tenant:101", "tenant:999"]) {
      await env.DB.prepare(
        "INSERT INTO workflows(workspace_id,id,name,definition,published_version,created_by) VALUES(?,?,?,'{}',?,'owner')",
      )
        .bind(tenant, type, type + "-" + tenant, type + "-v1")
        .run();
      await env.DB.prepare(
        "INSERT INTO workflow_versions(workspace_id,id,workflow_id,definition,owner_id,revision) VALUES(?,?,?,?,'owner',1)",
      )
        .bind(
          tenant,
          type + "-v1",
          type,
          JSON.stringify({
            nodes: [
              {
                type: nodeType,
                flowId: type,
                liveConnector: {
                  id: nodeType === "savia_request" ? "crm" : "sync",
                  revision: "r1",
                },
              },
            ],
          }),
        )
        .run();
      await env.DB.prepare(
        "INSERT INTO studio_objects(tenant_id,name,label,config) VALUES(?,?,'Page',?)",
      )
        .bind(
          tenant,
          type + "_" + tenant.slice(7),
          JSON.stringify({
            studio: {
              requestPage: { actions: [{ operationId: "execute_" + type }] },
            },
          }),
        )
        .run();
    }
    const deps = await appFor(agencyAdministratorAuthenticator(), {
      fetch: () => Response.json({ connectors: [] }),
    }).request(
      "/v1/savia-request/api/connectors/dependencies/" +
        type +
        "?tenant=tenant:101",
    );
    expect(await deps.json()).toEqual({
      connectors: [],
      forms: [type + "_101"],
      workflows: [
        { id: type, name: type + "-tenant:101", draft: false, published: true },
      ],
      truncated: false,
    });
    const response = await appFor(agencyAdministratorAuthenticator(), {
      fetch: () =>
        Response.json({ revision: "r1", actions: [{ flowId: type }] }),
    }).request(
      "/v1/savia-request/api/connectors/" +
        (nodeType === "savia_request" ? "crm" : "sync") +
        "/changes?tenant=tenant:101",
    );
    expect(await response.json()).toMatchObject({
      workflows: [type + "-tenant:101"],
      forms: [type + "_101"],
      truncated: false,
    });
  },
);

it("allows members to save only their private table shortcuts", async () => {
  const fetch = vi.fn((request: Request) =>
    Response.json({ actor: request.headers.get("x-savia-actor") }),
  );
  const app = appFor(agencyMemberAuthenticator(), { fetch });
  for (const [key, status] of [
    ["buttons%3Aclaims", 200],
    ["draft%3Aclaims", 403],
    ["canvas%3Aclaims", 403],
    ["buttons%3Aclaims%2Fother", 403],
  ] as const) {
    const res = await app.request(
      "/v1/savia-request/api/workspace/" + key + "?tenant=tenant:101",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: "[]",
      },
    );
    expect(res.status).toBe(status);
  }
  expect(fetch).toHaveBeenCalledOnce();
});
