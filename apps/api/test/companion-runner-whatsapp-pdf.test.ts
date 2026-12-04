import { env } from "cloudflare:workers";
import { OpenAPIHono } from "@hono/zod-openapi";
import { expect, it } from "vitest";
import { authenticationMiddleware } from "../src/auth/middleware";
import { registerCompanionRunnerRoutes } from "../src/companion-runner/routes";
import {
  createWhatsappPdfRunner,
  whatsappPdfRunnerCapability,
  whatsappPdfRunnerKind,
  whatsappPdfRunnerOptions,
} from "../src/companion-runner/whatsapp-pdf";
import { WhatsappInboundRepository } from "../src/whatsapp/inbound-repository";
import { whatsappInboundMediaKey } from "../src/whatsapp/media-key";
import type { WhatsappInboundInput } from "../src/whatsapp/inbound-contracts";
import { agencyMemberAuthenticator } from "./auth-fixtures";
import baseline from "../../../packages/db/migrations/0001_initial.sql?raw";
import connection from "../../../packages/db/migrations/0039_tenant_whatsapp_connections.sql?raw";
import inbox from "../../../packages/db/migrations/0040_whatsapp_assistant.sql?raw";
import native from "../../../packages/db/migrations/0041_whatsapp_native.sql?raw";
import claims from "../../../packages/db/migrations/0043_whatsapp_inbox_binding_snapshot.sql?raw";
import jobs from "../../../packages/db/migrations/0081_companion_runner_jobs.sql?raw";
import presence from "../../../packages/db/migrations/0120_companion_runner_presence.sql?raw";

it("streams a verified WhatsApp PDF only to the connection owner's capable, live Runner", async () => {
  const db = env.DB;
  const files = env.DOCUMENTS;
  const owner = "wa-pdf-owner";
  const other = "wa-pdf-other";
  const tenant = 701;
  const channel = "wa-pdf";
  const message: WhatsappInboundInput = {
    messageId: "wamid.fixture",
    phoneNumberId: "123456789",
    wabaId: "987654321",
    contactPhone: "573001234567",
    timestamp: new Date().toISOString(),
    text: "¿Cuál es el total?",
    native: {
      kind: "media",
      mediaType: "document",
      mediaId: "123456",
      mimeType: "application/pdf",
    },
  };
  const now = message.timestamp;
  for (const table of [
    "identity_principal",
    "tenants",
    "identity_tenant_membership",
  ]) {
    const ddl = baseline.match(
      new RegExp(
        `CREATE TABLE (?:IF NOT EXISTS )?["\u0060]?${table}["\u0060]? \\([\\s\\S]+?\\);`,
        "i",
      ),
    );
    if (!ddl) throw new Error(`Missing schema for ${table}`);
    await db.prepare(ddl[0]).run();
  }
  await db
    .prepare(
      "CREATE TABLE assistant_virtual_employees (id TEXT PRIMARY KEY, agency_id INTEGER, status TEXT)",
    )
    .run();
  for (const statement of [connection, inbox, native, claims, jobs, presence]
    .join("\n")
    .split(";")) {
    const sql = statement.replaceAll("--> statement-breakpoint", "").trim();
    if (sql) await db.prepare(sql).run();
  }
  await db.batch([
    db
      .prepare(
        "INSERT INTO tenants(id,id_slug,name,created_at,updated_at) VALUES(?,'wa-pdf','PDF test',?,?)",
      )
      .bind(tenant, now, now),
    ...[owner, other].map((id) =>
      db
        .prepare(
          "INSERT INTO identity_principal(id,issuer,subject,email,display_name,created_at,updated_at) VALUES(?,'test',?,?,?,?,?)",
        )
        .bind(id, id, `${id}@example.test`, id, now, now),
    ),
    db
      .prepare(
        "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,created_at,updated_at) VALUES('wa-pdf-member',?,?,'viewer',?,?)",
      )
      .bind(owner, tenant, now, now),
    db
      .prepare(
        "INSERT INTO assistant_virtual_employees(id,agency_id,status) VALUES('wa-employee',?,'active')",
      )
      .bind(tenant),
    db
      .prepare(
        "INSERT INTO tenant_whatsapp_connections(id,tenant_id,created_by_principal_id,nango_connection_id,nango_integration_id,status,phone_number_id,waba_id,created_at,updated_at) VALUES(?,?,?,'fake-nango','fake-integration','connected',?,?,?,?)",
      )
      .bind(
        channel,
        tenant,
        owner,
        message.phoneNumberId,
        message.wabaId,
        now,
        now,
      ),
    db
      .prepare(
        "INSERT INTO tenant_whatsapp_assistant_bindings(tenant_id,connection_id,employee_id,enabled,allowed_contacts,updated_by,created_at,updated_at,native_config) VALUES(?,?,'wa-employee',1,?,?,?,?,?)",
      )
      .bind(
        tenant,
        channel,
        JSON.stringify([message.contactPhone]),
        owner,
        now,
        now,
        JSON.stringify({ mediaUnderstanding: true }),
      ),
    db
      .prepare(
        "INSERT INTO whatsapp_inbox(message_id,phone_number_id,waba_id,contact_phone,normalized_contact,message_text,provider_timestamp,tenant_id,connection_id,state,lease_until,received_at,assigned_employee_id,assigned_owner_principal_id,input_payload) VALUES(?,?,?,?,?,?,?,?,?,'generating',?,?,'wa-employee',?,?)",
      )
      .bind(
        message.messageId,
        message.phoneNumberId,
        message.wabaId,
        message.contactPhone,
        message.contactPhone,
        message.text,
        now,
        tenant,
        channel,
        new Date(Date.now() + 240000).toISOString(),
        now,
        owner,
        JSON.stringify(message.native),
      ),
  ]);
  const binding = await new WhatsappInboundRepository(db).resolve(
    message.phoneNumberId,
    message.wabaId,
  );
  expect(binding?.ownerPrincipalId).toBe(owner);
  if (!binding) throw Error("Expected WhatsApp fixture binding");

  const pdf = "%PDF-1.7\nSynthetic WhatsApp fixture";
  const date = now.slice(0, 10);
  const key = await whatsappInboundMediaKey(
    date,
    tenant,
    channel,
    message.messageId,
  );
  const sha256 = "a".repeat(64);
  await files.put(key, pdf, {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { tenantId: String(tenant), sha256 },
  });
  const options = whatsappPdfRunnerOptions(db, files);
  const app = new OpenAPIHono();
  app.use(
    "*",
    authenticationMiddleware(db, {
      async authenticate(request) {
        const actor = await agencyMemberAuthenticator().authenticate(
          request,
          db,
        );
        return {
          ...actor,
          principal: {
            ...actor.principal,
            id: request.headers.get("x-test-principal") ?? owner,
          },
        };
      },
    }),
  );
  registerCompanionRunnerRoutes(app, db, options);
  const send = (path: string, body: unknown, principal = owner) =>
    app.request(`http://127.0.0.1:8787/v1/companion/runner${path}`, {
      method: "POST",
      headers: {
        "x-test-principal": principal,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const capabilities = [whatsappPdfRunnerCapability];
  await send("/claim", { capabilities });
  const pending = createWhatsappPdfRunner(db, files)(binding, message, {
    date,
    sha256,
    size: pdf.length,
  });
  type Claim = { id: string; lease: string; input: { assetId: string } };
  let claim: Claim | null = null;
  await expect
    .poll(async () => {
      claim = (
        await (
          await send("/claim", { capabilities })
        ).json<{ data: Claim | null }>()
      ).data;
      return claim;
    })
    .toMatchObject({ id: expect.any(String) });
  if (!claim) throw Error("Expected an authorized claim");
  const job = claim as Claim;
  const route = `/jobs/${job.id}`;
  const asset = { lease: job.lease, assetId: job.input.assetId };
  expect((await send(route + "/assets", asset, other)).status).toBe(409);
  expect(
    (await send(route + "/assets", { ...asset, assetId: crypto.randomUUID() }))
      .status,
  ).toBe(404);
  const download = await send(route + "/assets", asset);
  expect(download.status).toBe(200);
  expect(await download.text()).toBe(pdf);
  expect(
    (
      await send(route + "/complete", {
        lease: job.lease,
        result: { analysis: "Total: 42." },
      })
    ).status,
  ).toBe(200);
  await expect(pending).resolves.toBe("Total: 42.");
  const context = {
    action: "asset" as const,
    principalId: owner,
    kind: whatsappPdfRunnerKind,
    capability: whatsappPdfRunnerCapability,
    scope: "savia.api.write",
    scopeContext: {
      tenantId: `tenant:${tenant}`,
      extensionId: "whatsapp",
      resourceId: job.input.assetId,
    },
    assetId: job.input.assetId,
    input: job.input,
  };
  expect(await options.authorize!(context)).toBe(true);
  await db
    .prepare(
      "UPDATE tenant_whatsapp_assistant_bindings SET native_config='{}' WHERE tenant_id=?",
    )
    .bind(tenant)
    .run();
  expect(await options.authorize!(context)).toBe(false);
  expect(await files.head(key)).not.toBeNull();
});
