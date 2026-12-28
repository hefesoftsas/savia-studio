import { makeConfig } from "@savia/studio-shared/metadata";
import { seedTenantAgency } from "./tenant-fixtures";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { createTestApp } from "./test-app";
import {
  agencyAdministratorAuthenticator,
  agencyMemberAuthenticator,
  platformAdministratorAuthenticator,
} from "./auth-fixtures";
import { AuthenticationError } from "../src/auth/types";
import { runScheduledWorkflows } from "../src/workflows";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
);
beforeAll(async () => {
  for (const [, sql] of migrations.sort(([a], [b]) => a.localeCompare(b)))
    for (const statement of sql.split("--> statement-breakpoint")) {
      const normalized = statement
        .replace(/^--.*$/gm, "")
        .replace(/\s+/g, " ")
        .trim();
      if (normalized) await env.DB.exec(normalized);
    }
  await seedTenantAgency(env.DB, 101);
  await seedTenantAgency(env.DB, 202);
});
const prefix = "/v1/dynamic-crm/101/api";
const admin = () =>
  createApp(
    env.DB,
    env.DOCUMENTS,
    undefined,
    agencyAdministratorAuthenticator(),
  );
it("runs general-domain workflows with current persisted owner permissions", async () => {
  const app = createApp(
    env.DB,
    env.DOCUMENTS,
    undefined,
    platformAdministratorAuthenticator(),
  );
  const base = "/v1/studio/0/api";
  const headers = { "content-type": "application/json" };
  const draftResponse = await app.request(base + "/workflows", {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: "General process",
      definition: {
        trigger: { type: "manual" },
        nodes: [{ id: "done", type: "transform", values: { result: "ok" } }],
      },
    }),
  });
  expect(draftResponse.status).toBe(201);
  const reference = await app.request(base + "/openapi.json");
  expect(reference.status).toBe(200);
  expect(
    ((await reference.json()) as any).paths["/workflows/{id}/publish"].post
      .requestBody.content["application/json"].schema.properties.revision.type,
  ).toBe("integer");
  const { data: draft } = (await draftResponse.json()) as any;
  expect(
    (
      await app.request(`${base}/workflows/${draft.id}/publish`, {
        method: "POST",
        headers,
        body: JSON.stringify({ revision: draft.revision }),
      })
    ).status,
  ).toBe(200);
  await env.DB.prepare(
    "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES ('test-platform-admin','savia:test','workflow-owner','workflow@example.test','Workflow owner',1,'2026-01-01','2026-01-01') ON CONFLICT(id) DO NOTHING",
  ).run();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO identity_global_role(principal_id,role,created_at) VALUES ('test-platform-admin','platform_admin','2026-01-01')",
  ).run();
  const start = async (key: string) =>
    (await (
      await app.request(`${base}/workflows/${draft.id}/start`, {
        method: "POST",
        headers,
        body: JSON.stringify({ key, data: {} }),
      })
    ).json()) as any;
  const first = await start("authorized");
  await runScheduledWorkflows(env.DB);
  expect(
    (
      (await (
        await app.request(`${base}/workflow-executions/${first.data.id}`)
      ).json()) as any
    ).data.status,
  ).toBe("completed");
  const second = await start("revoked");
  await env.DB.prepare(
    "UPDATE identity_principal SET is_active=0 WHERE id='test-platform-admin'",
  ).run();
  await runScheduledWorkflows(env.DB);
  expect(
    (
      (await (
        await app.request(`${base}/workflow-executions/${second.data.id}`)
      ).json()) as any
    ).data.status,
  ).toBe("blocked");
  await env.DB.prepare(
    "UPDATE identity_principal SET is_active=1 WHERE id='test-platform-admin'",
  ).run();
  expect(
    (await admin().request(prefix + `/workflows/${draft.id}`)).status,
  ).toBe(404);
});
describe("CRM inside Savia", () => {
  it("rejects anonymous, viewer and foreign agency requests", async () => {
    const anonymous = createApp(env.DB, env.DOCUMENTS, undefined, {
      authenticate: async () => {
        throw new AuthenticationError("AUTHENTICATION_REQUIRED", "Sign in");
      },
    });
    expect((await anonymous.request(prefix + "/objects")).status).toBe(401);
    const viewer = createApp(
      env.DB,
      env.DOCUMENTS,
      undefined,
      agencyMemberAuthenticator(),
    );
    expect((await viewer.request(prefix + "/objects")).status).toBe(403);
    for (const [suffix, method] of [
      ["/office", "GET"],
      ["/revisions", "GET"],
      ["/revisions/1/download", "GET"],
      ["/revisions", "POST"],
    ]) {
      expect(
        (
          await anonymous.request(prefix + "/file/office-test" + suffix, {
            method,
          })
        ).status,
      ).toBe(401);
      expect(
        (
          await viewer.request(prefix + "/file/office-test" + suffix, {
            method,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await admin().request(
            "/v1/dynamic-crm/202/api/file/office-test" + suffix,
            { method },
          )
        ).status,
      ).toBe(403);
    }
    expect(
      (await admin().request("/v1/dynamic-crm/202/api/objects")).status,
    ).toBe(403);
  });
  it("starts without industry templates and isolates tenant data", async () => {
    const app = admin();
    const bootstrap = await app.request(prefix + "/bootstrap", {
      method: "POST",
    });
    expect(bootstrap.status).toBe(200);
    expect(bootstrap.headers.get("X-Savia-Bootstrap-Replica")).toBe(
      "unchanged",
    );
    const objects = (await (await app.request(prefix + "/objects")).json()) as {
      data: { count: number }[];
    };
    expect(objects.data).toHaveLength(0);
    expect(objects.data.every((o) => o.count === 0)).toBe(true);
    const other = createApp(
      env.DB,
      env.DOCUMENTS,
      undefined,
      platformAdministratorAuthenticator(),
    );
    const result = await other.request("/v1/dynamic-crm/202/api/objects");
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({
      data: [],
      menuLayout: null,
      menuLayoutRevision: expect.any(String),
    });
  });
  it("serves agency workspaces on the canonical /v1/studio prefix", async () => {
    const app = admin();
    expect(
      (await app.request(prefix + "/bootstrap", { method: "POST" })).status,
    ).toBe(200);
    const canonical = await app.request("/v1/studio/101/api/objects");
    expect(canonical.status).toBe(200);
    const legacy = await app.request("/v1/dynamic-crm/101/api/objects");
    expect(legacy.status).toBe(200);
    expect(await canonical.json()).toEqual(await legacy.json());
    const reference = await app.request("/v1/studio/101/api/openapi.json");
    expect(reference.status).toBe(200);
    expect(((await reference.json()) as any).servers?.[0]?.url ?? "").toContain(
      "/v1/studio/101",
    );
  });
});

it.each(["studio", "dynamic-crm"])(
  "replays a collection creation through the %s API route",
  async (route) => {
    const app = admin();
    const api = `/v1/${route}/101/api`;
    const body = JSON.stringify({
      name: `create_retry_${route.replace("-", "_")}`,
      label: "Collection retry",
      config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
    });
    const headers = {
      "Content-Type": "application/json",
      "Idempotency-Key": "integration-record",
      "X-Savia-Collection-Create-Key": crypto.randomUUID(),
    };

    const created = await app.request(api + "/objects", {
      method: "POST",
      headers,
      body,
    });
    expect(created.status).toBe(201);
    const replay = await app.request(api + "/objects", {
      method: "POST",
      headers,
      body,
    });
    expect(replay.status).toBe(201);
    expect(await replay.json()).toEqual(await created.json());
  },
);

it("persists records across requests, checks versions, and isolates exports and attachments", async () => {
  const app = admin();
  await app.request(prefix + "/bootstrap", { method: "POST" });
  const headers = {
    "content-type": "application/json",
    "idempotency-key": "integration-record",
  };
  const collection = await app.request(prefix + "/objects", {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: "account",
      label: "Empresas",
      config: {
        version: 2,
        fields: { name: { type: "Textbox", label: "Nombre", required: true } },
        fieldOrder: ["name"],
      },
    }),
  });
  expect(collection.status).toBe(201);
  const response = await app.request(prefix + "/records/account", {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "Prueba de integración" }),
  });
  expect(response.status).toBe(201);
  const created = (await response.json()) as {
    data: { id: string; _version: number };
  };
  const id = created.data.id;
  const repeated = await app.request(prefix + "/records/account", {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "Prueba de integración" }),
  });
  expect(((await repeated.json()) as { data: { id: string } }).data.id).toBe(
    id,
  );
  const persisted = await admin().request(prefix + "/records/account/" + id);
  expect(
    ((await persisted.json()) as { data: { name: string } }).data.name,
  ).toBe("Prueba de integración");
  const stale = await app.request(prefix + "/records/account/" + id, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ name: "Cambio", _version: 999 }),
  });
  expect(stale.status).toBe(409);
  const attachmentBytes = Uint8Array.of(0x00, 0x7f, 0x80, 0xff);
  const form = new FormData();
  form.append(
    "file",
    new File([attachmentBytes], "example.bin", {
      type: "application/octet-stream",
    }),
  );
  const upload = await app.request(prefix + "/files/account/" + id, {
    method: "POST",
    body: form,
  });
  expect(upload.status).toBe(201);
  const file = (await upload.json()) as { data: { id: string } };
  const download = await app.request(
    prefix + "/file/" + file.data.id + "/download",
  );
  expect(download.status).toBe(200);
  expect(download.headers.get("content-type")).toBe("application/octet-stream");
  expect(new Uint8Array(await download.arrayBuffer())).toEqual(attachmentBytes);
  const other = createApp(
    env.DB,
    env.DOCUMENTS,
    undefined,
    platformAdministratorAuthenticator(),
  );
  expect(
    (await other.request("/v1/dynamic-crm/202/api/records/account/" + id))
      .status,
  ).toBe(404);
  expect(
    (
      await other.request(
        "/v1/dynamic-crm/202/api/file/" + file.data.id + "/download",
      )
    ).status,
  ).toBe(404);
  const csv = await app.request(prefix + "/export/account");
  expect(csv.headers.get("content-type")).toContain("text/csv");
  expect(await csv.text()).toContain("Prueba de integración");
});

it("encrypts integration credentials using the configured Savia CRM key", async () => {
  const app = createTestApp({
    auth: agencyAdministratorAuthenticator(),
    documents: env.DOCUMENTS,
    studioIntegrationKey: "integration-test-key-with-at-least-32-characters",
  });
  const headers = { "content-type": "application/json" };
  const created = await app.request(prefix + "/integrations", {
    method: "POST",
    headers,
    body: JSON.stringify({
      document: {
        openapi: "3.0.3",
        info: { title: "Integration test", version: "1" },
        paths: {},
      },
    }),
  });
  expect(created.status).toBe(201);
  const {
    data: { id },
  } = (await created.json()) as { data: { id: string } };
  const saved = await app.request(prefix + `/integrations/${id}/connection`, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      mode: "external",
      baseUrl: "https://api.github.com",
      authType: "bearer",
      secret: "test-private-value",
    }),
  });
  expect(saved.status).toBe(200);
  expect(await saved.text()).not.toContain("test-private-value");
  const row = await env.DB.prepare(
    "SELECT encrypted_secret FROM studio_integrations WHERE id=?",
  )
    .bind(id)
    .first<{ encrypted_secret: string }>();
  expect(row?.encrypted_secret).toBeTruthy();
  expect(row?.encrypted_secret).not.toContain("test-private-value");
});

it("preserves an encoded record ID through the Studio detail and mutation routes", async () => {
  const app = admin();
  const base = "/v1/studio/101/api";
  const created = await app.request(base + "/objects", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "link_orders",
      label: "Orders",
      config: {
        version: 2,
        fields: { name: { type: "Textbox", label: "Name" } },
        fieldOrder: ["name"],
      },
    }),
  });
  expect(created.status).toBe(201);
  const id = "order#2026?";
  await env.DB.prepare(
    "INSERT INTO studio_records(tenant_id, object_name, id, data) VALUES (?, ?, ?, ?)",
  )
    .bind("tenant:101", "link_orders", id, '{"name":"Order from Pages"}')
    .run();

  const path = "/link_orders/" + encodeURIComponent(id);
  const record = await app.request(base + "/records" + path);
  expect(record.status).toBe(200);
  expect(await record.json()).toMatchObject({ data: { id } });
  const detail = await app.request(base + "/record-detail" + path + "?page=1");
  expect(detail.status).toBe(200);
  expect(await detail.json()).toMatchObject({ data: { record: { id } } });
  const recordUrl = base + "/records" + path;
  const headers = { "content-type": "application/json" };
  const updated = await app.request(recordUrl, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ name: "Edited order", _version: 1 }),
  });
  expect(updated.status).toBe(200);
  expect(await updated.json()).toMatchObject({
    data: { id, name: "Edited order", _version: 2 },
  });
  const deleted = await app.request(recordUrl + "?version=2", {
    method: "DELETE",
  });
  expect(deleted.status).toBe(200);
  expect(await deleted.json()).toMatchObject({ data: { id, _version: 3 } });
  const restored = await app.request(recordUrl + "/restore", {
    method: "POST",
    headers,
    body: JSON.stringify({ version: 3 }),
  });
  expect(restored.status).toBe(200);
  expect(await restored.json()).toMatchObject({
    data: { id, name: "Edited order", _version: 4 },
  });
});

it("allows members to discover only shared CRM collections and rejects writes and foreign tenants", async () => {
  const manager = admin();
  for (const name of ["shared_contacts", "private_contacts"]) {
    await manager.request(prefix + "/objects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name,
        label: name,
        config: {
          version: 2,
          fields: { name: { type: "Textbox", label: "Name" } },
          fieldOrder: ["name"],
        },
      }),
    });
  }
  await env.DB.prepare(
    "INSERT INTO crm_collection_bindings(tenant_id,object_name,source_id,resource,config) VALUES(?,?,?,?,?)",
  )
    .bind(
      "tenant:101",
      "shared_contacts",
      "hubspot",
      "contacts",
      JSON.stringify({
        kind: "crm",
        provider: "hubspot",
        resource: "contacts",
        accessScope: "tenant",
        principalId: "owner",
        connectionId: "shared-connection",
        accountId: "123",
      }),
    )
    .run();
  const member = createApp(
    env.DB,
    env.DOCUMENTS,
    undefined,
    agencyMemberAuthenticator(),
  );
  const response = await member.request(prefix + "/objects");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    data: [{ name: "shared_contacts", exportFields: [] }],
  });
  expect(
    (await member.request(prefix + "/export/shared_contacts")).status,
  ).toBe(403);
  const bootstrap = await member.request(prefix + "/bootstrap", {
    method: "POST",
  });
  expect(bootstrap.status).toBe(200);
  expect(bootstrap.headers.get("X-Savia-Bootstrap-Replica")).toBe("unchanged");
  expect(
    (await member.request(prefix + "/objects/private_contacts")).status,
  ).toBe(403);
  expect(
    (
      await member.request(prefix + "/records/shared_contacts", {
        method: "POST",
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await member.request(prefix + "/crm-workspace/install", {
        method: "POST",
      })
    ).status,
  ).toBe(403);
  await env.DB.prepare(
    "INSERT INTO access_revisions(scope) VALUES('tenant:101') ON CONFLICT(scope) DO NOTHING",
  ).run();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES('test-agency-member','savia:test','test-agency-member','member@savia.test','Savia Test Member',1,'2026-01-01','2026-01-01')",
  ).run();
  await env.DB.prepare(
    "INSERT INTO access_roles(scope,id,name,label,description,enabled,protected) VALUES('tenant:101','audit-visible','audit-visible','Audit visible','',1,0)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO access_grants(id,scope,role_id,resource,action,predicate,fields) VALUES('audit-visible-read','tenant:101','audit-visible','collection:shared_contacts','read','{\"all\":true}','[]')",
  ).run();
  await env.DB.prepare(
    "INSERT INTO access_assignments(scope,principal_id,role_id) VALUES('tenant:101','test-agency-member','audit-visible')",
  ).run();
  expect(
    (
      await member.request(prefix + "/audit/member-event", {
        method: "DELETE",
      })
    ).status,
  ).toBe(403);
  expect((await member.request("/v1/dynamic-crm/202/api/objects")).status).toBe(
    403,
  );
});

describe("local synchronization transport", () => {
  it("preserves authentication, stable IDs and conflict master data", async () => {
    const app = admin();
    expect(
      (await app.request("/v1/dynamic-crm/202/api/local-sync/manifest")).status,
    ).toBe(403);
    const manifest = await app.request(prefix + "/local-sync/manifest");
    expect(manifest.status).toBe(200);
    const objects: any = await (await app.request(prefix + "/objects")).json();
    const name = objects.data.find(
      (o: any) => !o.config.studio?.collection,
    )?.name;
    expect(name).toBeTruthy();
    const response = await app.request(prefix + "/local-sync/push/" + name, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mutationId: "missing-sync-master",
        action: "update",
        id: "missing-record",
        baseVersion: 1,
        data: {},
      }),
    });
    expect(response.status).toBe(409);
    const conflict: any = await response.json();
    expect(conflict).toHaveProperty("master", null);
    expect(conflict).toHaveProperty("data", null);
  });
});

it("preserves conflict master through the platform tenant transport", async () => {
  const app = createApp(
    env.DB,
    env.DOCUMENTS,
    undefined,
    platformAdministratorAuthenticator(),
  );
  const base = "/v1/studio/0/api";
  const object = await app.request(base + "/objects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "sync_platform",
      label: "Sync",
      config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
    }),
  });
  expect(object.status, await object.text()).toBe(201);
  const response = await app.request(base + "/local-sync/push/sync_platform", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mutationId: "platform-sync-conflict",
      action: "update",
      id: "missing",
      baseVersion: 1,
      data: {},
    }),
  });
  expect(response.status).toBe(409);
  expect(await response.json()).toHaveProperty("master", null);
});

it("forwards principal binding through both authenticated synchronization gateways", async () => {
  const app = createApp(
    env.DB,
    env.DOCUMENTS,
    undefined,
    platformAdministratorAuthenticator(),
  );
  for (const base of ["/v1/studio/0/api", "/v1/dynamic-crm/101/api"]) {
    const response = await app.request(base + "/local-sync/manifest", {
      headers: { "X-Savia-Sync-Principal": "wrong-principal" },
    });
    expect(response.status).toBe(403);
  }
});

it.each(["/summary", "?q=Ana&page=3"])(
  "preserves cancellation when forwarding a Studio collection read (%s)",
  async (suffix) => {
    let forwarded: Request | undefined;
    const app = createTestApp({
      documents: env.DOCUMENTS,
      auth: agencyAdministratorAuthenticator(),
      collectionGatewayFactory: () => ({
        async prepare() {},
        async fetch(request) {
          forwarded = request;
          return Response.json({ total: 6 });
        },
      }),
    });
    const controller = new AbortController();
    const response = await app.request(
      `/v1/studio/101/api/records/hubspot_contacts${suffix}`,
      { signal: controller.signal },
    );
    expect(response.status).toBe(200);
    expect(forwarded?.signal.aborted).toBe(false);
    controller.abort();
    expect(forwarded?.signal.aborted).toBe(true);
  },
);

it("preserves upstream no-transform on authenticated plugin HTML and keeps JSON no-store", async () => {
  const app = createTestApp({
    documents: env.DOCUMENTS,
    auth: agencyAdministratorAuthenticator(),
    collectionGatewayFactory: () => ({
      async prepare() {},
      async fetch(request) {
        if (new URL(request.url).pathname.endsWith("/shell")) {
          return new Response(
            "<!doctype html><html><body>plugin</body></html>",
            {
              headers: {
                "content-type": "text/html; charset=utf-8",
                "cache-control": "private, no-store, no-transform",
                "content-security-policy":
                  "default-src 'none'; script-src 'self';",
              },
            },
          );
        }
        return Response.json(
          { data: [] },
          {
            headers: { "cache-control": "private, no-store" },
          },
        );
      },
    }),
  });

  const shell = await app.request(
    "/v1/studio/101/api/plugin-store/custom.demo/shell?screen=cotizador_por_pasos&view=records",
  );
  expect(shell.status, await shell.clone().text()).toBe(200);
  expect(shell.headers.get("cache-control")).toBe("no-store, no-transform");
  expect(shell.headers.get("content-security-policy")).toBe(
    "default-src 'none'; script-src 'self';",
  );

  const json = await app.request("/v1/studio/101/api/records/example");
  expect(json.status).toBe(200);
  expect(json.headers.get("cache-control")).toBe("no-store");
});

it("generates numeric and collection schemas for the expanded low-code fields", async () => {
  const app = admin();
  const created = await app.request(prefix + "/objects", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "field_contracts",
      label: "Field contracts",
      description: "",
      config: makeConfig({
        rate: {
          type: "Percentage",
          label: "Rate",
          required: true,
          config: { decimals: 1 },
        },
        score: {
          type: "Rating",
          label: "Score",
          required: true,
          config: { maximum: 10 },
        },
        tags: {
          type: "MultiSelect",
          label: "Tags",
          required: true,
          options: [{ value: "a", label: "A" }],
        },
        notes: { type: "RichText", label: "Notes", required: true },
        appointment: { type: "DateTime", label: "Appointment", required: true },
        time: { type: "Time", label: "Time", required: true },
      }),
    }),
  });
  expect(created.status).toBe(201);
  const response = await app.request(prefix + "/openapi.json");
  expect(response.status).toBe(200);
  const document = (await response.json()) as any;
  const fields = document.components.schemas.field_contracts_Create.properties;
  expect(fields.rate).toMatchObject({
    type: "number",
    minimum: 0,
    maximum: 100,
    multipleOf: 0.1,
  });
  expect(fields.score).toMatchObject({
    type: "integer",
    minimum: 1,
    maximum: 10,
  });
  expect(fields.tags).toMatchObject({
    type: "array",
    items: { type: "string", enum: ["a"] },
    minItems: 1,
  });
  expect(fields.notes).toMatchObject({ type: "string", maxLength: 100000 });
  expect(fields.appointment.format).toBe("date-time");
  expect(fields.time.pattern).toBeTruthy();
});
