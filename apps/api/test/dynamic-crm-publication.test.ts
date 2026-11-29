import { seedTenantAgency } from "./tenant-fixtures";
import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { createApp } from "../src/app";
import {
  agencyAdministratorAuthenticator,
  agencyMemberAuthenticator,
  platformAdministratorAuthenticator,
} from "./auth-fixtures";
import { makeConfig } from "@savia/studio-shared/metadata";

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
const app = () =>
  createApp(
    env.DB,
    env.DOCUMENTS,
    undefined,
    agencyAdministratorAuthenticator(),
  );
const headers = { "content-type": "application/json" };
async function object(
  name: string,
  fields: Parameters<typeof makeConfig>[0] = {},
) {
  const definition = {
    name,
    label: "Clientes de prueba",
    description: "Definidos desde CRM",
    config: makeConfig({
      name: { type: "Textbox", label: "Nombre", required: true },
      email: {
        type: "Textbox",
        label: "Correo",
        config: { format: "email", unique: true },
      },
      age: {
        type: "Number",
        label: "Edad",
        config: { integer: true, minimum: 0 },
      },
      status: {
        type: "Dropdown",
        label: "Estado",
        options: [{ value: "new", label: "Nuevo" }],
      },
      ...fields,
    }),
  };
  expect(
    (
      await app().request(prefix + "/objects", {
        method: "POST",
        headers,
        body: JSON.stringify(definition),
      })
    ).status,
  ).toBe(201);
  return definition;
}

it("documents pending uploads for collections with R2 attachment fields", async () => {
  await object("resumable_files", {
    evidence: { type: "R2Attachment", label: "Evidencia" },
  });
  await object("without_files");
  const response = await app().request(prefix + "/openapi.json");
  expect(response.status).toBe(200);
  const spec: any = await response.json();
  expect(spec.paths["/file-drafts/without_files"]).toBeUndefined();
  expect(
    spec.paths["/file-drafts/resumable_files"]?.get?.parameters,
  ).toContainEqual(
    expect.objectContaining({ name: "recordId", in: "query", required: false }),
  );
});

it("lets the uploader resume a pending attachment on the record created by its bundle", async () => {
  const name = "resumable_bundle_files";
  await object(name, {
    evidence: { type: "R2Attachment", label: "Evidencia" },
  });
  const crm = app();
  const drafts = `${prefix}/file-drafts/${name}`;
  const key = "pending-bundle-upload";
  const upload = new FormData();
  upload.set("field", "evidence");
  upload.set("createRequestKey", key);
  upload.set(
    "file",
    new File(["proof"], "proof.pdf", { type: "application/pdf" }),
  );
  const staged = await crm.request(drafts, { method: "POST", body: upload });
  expect(staged.status, await staged.clone().text()).toBe(201);
  const { data: file } = (await staged.json()) as {
    data: { id: string; version: number };
  };
  const list = async (recordId?: string) => {
    const url = recordId ? `${drafts}?recordId=${recordId}` : drafts;
    const response = await crm.request(url);
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()) as { data: Array<Record<string, unknown>> };
  };
  expect(await list()).toEqual({ data: [] });

  const saved = await crm.request(`${prefix}/record-bundles/${name}`, {
    method: "POST",
    headers: { ...headers, "Idempotency-Key": key },
    body: JSON.stringify({
      record: { data: { name: "Confirmed" } },
      relations: [],
    }),
  });
  expect(saved.status, await saved.clone().text()).toBe(200);
  const { data: record } = (await saved.json()) as {
    data: { id: string; created_by: string | null };
  };
  const uploader = await env.DB.prepare(
    "SELECT created_by FROM studio_file_drafts WHERE id=?",
  )
    .bind(file.id)
    .first<string>("created_by");
  expect(uploader).toEqual(expect.any(String));
  expect(record.created_by).toBe(uploader);
  const available = await list();
  expect(available.data).toEqual([
    expect.objectContaining({
      id: file.id,
      recordId: record.id,
      name: "proof.pdf",
      field: "evidence",
    }),
  ]);
  expect(await list(record.id)).toEqual(available);

  const associated = await crm.request(
    `${prefix}/file-drafts/${file.id}/attach`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ recordId: record.id, version: file.version }),
    },
  );
  expect(associated.status, await associated.clone().text()).toBe(200);
  expect(await list()).toEqual({ data: [] });
  expect(await list(record.id)).toEqual({ data: [] });
});

it("publishes individual typed paths from current agency metadata and refreshes after schema edits", async () => {
  const definition = await object("published_clients");
  const response = await app().request(prefix + "/openapi.json");
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const spec: any = await response.json();
  expect(spec.openapi).toBe("3.1.0");
  expect(
    spec.paths["/record-bundles/published_clients"].post.parameters,
  ).toContainEqual(
    expect.objectContaining({
      name: "receipt",
      in: "query",
      schema: { type: "string", enum: ["only"] },
    }),
  );
  for (const provider of ["salesforce", "zoho", "pipedrive"]) {
    expect(spec.paths[`/crm-workspace/${provider}`].get.operationId).toBe(
      `discover_${provider}_screens`,
    );
    expect(
      spec.paths[`/crm-workspace/${provider}/install`].post.requestBody.content[
        "application/json"
      ].schema.properties.resources.items.enum,
    ).toEqual(["contacts", "companies", "deals"]);
  }

  const selection =
    spec.paths["/crm-workspace/install"].post.requestBody.content[
      "application/json"
    ].schema.properties.resources;
  expect(selection.minItems).toBe(1);
  expect(selection.items.enum).toContain("contacts");
  expect(
    spec.paths["/crm-workspace"].get.responses[200].content["application/json"]
      .schema.properties.data.properties.objects.items.properties.installed,
  ).toEqual({ type: "boolean" });

  expect(spec.paths["/objects/{name}/deletion-preview"].get.operationId).toBe(
    "preview_screen_deletion",
  );
  expect(
    spec.paths["/objects/{name}"].delete.requestBody.content["application/json"]
      .schema.properties.deleteRelated.default,
  ).toBe(false);

  expect(
    spec.paths["/objects/{name}/performance"].patch.requestBody.content[
      "application/json"
    ].schema.properties.performance.properties.indexes.maxItems,
  ).toBe(4);
  expect(spec.paths["/file/{id}/office"].get.operationId).toBe(
    "office_file_metadata",
  );
  expect(
    spec.paths["/file/{id}/revisions"].post.requestBody.content[
      "multipart/form-data"
    ].schema.required,
  ).toEqual(["version", "file"]);
  expect(
    spec.paths["/file/{id}/revisions/{version}/download"].get.responses[200],
  ).toBeTruthy();
  expect(spec.servers).toEqual([{ url: prefix }]);
  expect(spec.paths["/published/published_clients"].post.operationId).toBe(
    "published_clients_create",
  );
  expect(spec.paths["/published/published_clients/{id}"].patch).toBeTruthy();
  const input = spec.components.schemas.published_clients_Create;
  expect(input.required).toContain("name");
  expect(input.properties.name.minLength).toBe(1);
  expect(JSON.stringify(input.properties.email)).toContain('"format":"email"');
  expect(JSON.stringify(input.properties.age)).toContain('"minimum":0');
  expect(input.properties).not.toHaveProperty("id");
  const next = {
    ...definition,
    version: 1,
    config: makeConfig({
      ...definition.config.fields,
      city: { type: "Textbox", label: "Ciudad" },
    }),
  };
  expect(
    (
      await app().request(prefix + "/objects/published_clients", {
        method: "PUT",
        headers,
        body: JSON.stringify(next),
      })
    ).status,
  ).toBe(200);
  const updated: any = await (
    await app().request(prefix + "/openapi.json")
  ).json();
  expect(
    updated.components.schemas.published_clients_Create.properties.city,
  ).toBeDefined();
  expect(
    updated.components.schemas.published_clients_Create["x-crm-schema-version"],
  ).toBe(2);
});

it("executes literal CRUD with existing validation, idempotency, versions and deletion", async () => {
  await object("crud_clients");
  const path = prefix + "/published/crud_clients";
  expect(
    (
      await app().request(path, {
        method: "POST",
        headers,
        body: '{"email":"bad"}',
      })
    ).status,
  ).toBe(422);
  const request = {
    method: "POST",
    headers: { ...headers, "idempotency-key": "published-create" },
    body: JSON.stringify({ name: "Ana", email: "ana@example.test", age: 25 }),
  };
  const created = await app().request(path, request);
  expect(created.status).toBe(201);
  const { data }: any = await created.json();
  expect(
    ((await (await app().request(path, request)).json()) as any).data.id,
  ).toBe(data.id);
  expect(
    ((await (await app().request(path + "/" + data.id)).json()) as any).data
      .name,
  ).toBe("Ana");
  expect(((await (await app().request(path)).json()) as any).total).toBe(1);
  expect(
    (
      await app().request(path + "/" + data.id, {
        method: "PATCH",
        headers,
        body: '{"_version":999,"name":"Otra"}',
      })
    ).status,
  ).toBe(409);
  const updated = await app().request(path + "/" + data.id, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ _version: data._version, name: "Ana María" }),
  });
  expect(updated.status).toBe(200);
  const version = ((await updated.json()) as any).data._version;
  expect(
    (
      await app().request(path + "/" + data.id + "?version=" + version, {
        method: "DELETE",
      })
    ).status,
  ).toBe(200);
  expect((await app().request(path + "/" + data.id)).status).toBe(404);
  expect((await app().request(prefix + "/published/unknown")).status).toBe(404);
  expect(
    (await app().request(path + "/" + data.id + "/restore", { method: "POST" }))
      .status,
  ).toBe(404);
});

it("does not expose another tenant's schemas and protects documentation with CRM permissions", async () => {
  await object("private_clients");
  expect(
    (await app().request("/v1/dynamic-crm/202/api/openapi.json")).status,
  ).toBe(403);
  const viewer = createApp(
    env.DB,
    env.DOCUMENTS,
    undefined,
    agencyMemberAuthenticator(),
  );
  expect((await viewer.request(prefix + "/openapi.json")).status).toBe(403);
  expect((await viewer.request(prefix + "/docs")).status).toBe(403);
  const platform = createApp(
    env.DB,
    env.DOCUMENTS,
    undefined,
    platformAdministratorAuthenticator(),
  );
  const other: any = await (
    await platform.request("/v1/dynamic-crm/202/api/openapi.json")
  ).json();
  expect(other.paths).not.toHaveProperty("/published/private_clients");
  const docs = await app().request(prefix + "/docs");
  expect(docs.status).toBe(200);
  expect(docs.headers.get("content-type")).toContain("text/html");
  const html = await docs.text();
  expect(html).toContain("Scalar");
  expect(html).toContain("http://localhost/v1/dynamic-crm/101/api");
  expect(html).toContain("/published/private_clients");
  expect(html).not.toContain("{object}");
});

it("renders untrusted metadata as document content without opening HTML script tags", async () => {
  const definition = await object("escaped_clients");
  const unsafe = "</script><script>alert('metadata')</script>";
  expect(
    (
      await app().request(prefix + "/objects/escaped_clients", {
        method: "PUT",
        headers,
        body: JSON.stringify({ ...definition, label: unsafe, version: 1 }),
      })
    ).status,
  ).toBe(200);
  const html = await (await app().request(prefix + "/docs")).text();
  expect(html).not.toContain(unsafe);
});
