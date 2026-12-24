import { env } from "cloudflare:workers";
import { makeConfig } from "@savia/studio-shared/metadata";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { previewTrialFields } from "../src/public-forms/preview-trial";
import type { PublicQuoteAdapter } from "../src/public-forms/service";
import { publicCoreTools } from "../src/tenant-mcp/public-core";
import { createPublicLinkToken } from "../src/public-links/lifecycle";
import { platformAdministratorAuthenticator } from "./auth-fixtures";
import { seedTenantAgency } from "./tenant-fixtures";
import { createTestApp } from "./test-app";

const origin = "https://savia-preview.hefesoft.com";
const tenantId = 910297;
const tenant = "tenant:" + tenantId;
const objectName = "cotizador_por_pasos";
const pluginId = "example.quotes";
const version = "2.6.0";
const id = "5c9eb07b-f093-4d7c-aeb6-35e12e254af8";
const token = createPublicLinkToken();
const marker = {
  previewTrial: true,
  version: 1,
  tenant,
  objectName,
  pluginId,
  pluginVersion: version,
};
const base = "/api/public/forms/" + token;
const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([a], [b]) => a.localeCompare(b));

beforeAll(async () => {
  for (const [, sql] of migrations)
    for (const statement of sql.split("--> statement-breakpoint")) {
      const normalized = statement
        .replace(/^--.*$/gm, "")
        .replace(/\s+/g, " ")
        .trim();
      if (normalized) await env.DB.exec(normalized);
    }
  await seedTenantAgency(env.DB, tenantId);
  await env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES(?,?,?,?,?)",
  )
    .bind(
      tenant,
      objectName,
      "Trial quotes",
      "",
      JSON.stringify(
        makeConfig({
          name: { type: "Textbox", label: "Name" },
        }),
      ),
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO studio_extension_installations(tenant_id,id,version,enabled,manifest) VALUES(?,?,?,1,?)",
  )
    .bind(tenant, pluginId, version, JSON.stringify({ id: pluginId, version }))
    .run();
});

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM public_form_submissions WHERE form_id=?").bind(
      id,
    ),
    env.DB.prepare("DELETE FROM public_forms WHERE id=?").bind(id),
    env.DB.prepare(
      "UPDATE studio_extension_installations SET enabled=1,version=? WHERE tenant_id=? AND id=?",
    ).bind(version, tenant, pluginId),
    env.DB.prepare(
      "INSERT INTO public_forms(id,token,tenant_id,object_name,kind,title,fields,snapshot,daily_limit,return_result,agent_enabled,discoverable,expires_at,created_by,created_at) VALUES(?,?,?,?,'quote','Preview trial',?,?,25,1,1,0,?,?,?)",
    ).bind(
      id,
      token,
      tenant,
      objectName,
      JSON.stringify(previewTrialFields),
      JSON.stringify(marker),
      "2099-01-01T00:00:00.000Z",
      "test",
      "2026-01-01T00:00:00.000Z",
    ),
  ]);
});

function setup(publicOrigin = origin) {
  const unexpected = async (): Promise<never> => {
    throw new Error("Live adapter must not run");
  };
  const quote: PublicQuoteAdapter = {
    publish: vi.fn(unexpected),
    validate: vi.fn(unexpected),
    execute: vi.fn(unexpected),
    assertAvailable: vi.fn(unexpected),
    presentation: vi.fn(unexpected),
    lookupVehicle: vi.fn(unexpected),
    quoteStatus: vi.fn(unexpected),
  };
  const verify = vi.fn(async () =>
    Response.json({
      success: true,
      hostname: new URL(publicOrigin).hostname,
      action: "public_submit",
      cdata: id,
    }),
  );
  const limit = vi.fn(async () => ({ success: true }));
  const app = createTestApp({
    auth: platformAdministratorAuthenticator(),
    publicForms: {
      publicOrigin,
      quote,
      siteKey: "test-site-key",
      secretKey: "test-secret-key",
      fetch: verify as typeof fetch,
      rateLimiter: { limit },
    },
  });
  const send = (path: string, body: unknown) =>
    app.request(publicOrigin + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { app, send, quote, verify, limit };
}

function submission(
  values = { vehicle: "compact", use: "private", protection: "basic" },
) {
  return {
    submissionId: crypto.randomUUID(),
    token: crypto.randomUUID(),
    values,
  };
}

async function expectNoRecords() {
  expect(
    await env.DB.prepare(
      "SELECT count(*) AS n FROM studio_records WHERE tenant_id=?",
    )
      .bind(tenant)
      .first(),
  ).toEqual({ n: 0 });
}

it("serves and submits an explicitly simulated trial without live adapters or CRM records", async () => {
  const { app, send, quote, verify } = setup();
  const definition = await app.request(origin + base);
  expect(definition.status).toBe(200);
  expect(await definition.json()).toMatchObject({
    previewTrial: true,
    vehicleLookupEnabled: false,
    agentEnabled: true,
  });
  const input = submission();
  const first = await send(base, input);
  expect(first.status, await first.clone().text()).toBe(200);
  const result = (await first.json()) as {
    result: {
      simulated: boolean;
      quotes: Array<{ simulated: boolean; premiumTotal: number }>;
      unavailable: number;
    };
  };
  expect(result.result).toMatchObject({ simulated: true, unavailable: 0 });
  expect(result.result.quotes.length).toBeGreaterThan(0);
  for (const quote of result.result.quotes) {
    expect(quote.simulated).toBe(true);
    expect(quote.premiumTotal).toBeGreaterThan(0);
  }
  const receipt = await app.request(
    origin + base + "/status/" + input.submissionId,
  );
  expect(receipt.status).toBe(200);
  expect(await receipt.json()).toMatchObject({
    state: "complete",
    receipt: { ok: true, result: result.result },
  });
  const second = await send(
    base,
    submission({ vehicle: "suv", use: "work", protection: "full" }),
  );
  expect(second.status).toBe(200);
  expect(verify).toHaveBeenCalledTimes(2);
  for (const fn of Object.values(quote)) expect(fn).not.toHaveBeenCalled();
  await expectNoRecords();
});

it("requires explicit consent and permits one simulated agent claim with prices only", async () => {
  const { app, send, quote } = setup();
  const descriptor = await app.request(origin + base + "/agent");
  expect(descriptor.status).toBe(200);
  expect(await descriptor.json()).toMatchObject({ simulated: true });
  const input = {
    ...submission(),
    authorizationCode: createPublicLinkToken(),
    consent: true,
  };
  const authorize = base + "/agent/authorize";
  expect((await send(authorize, { ...input, consent: false })).status).toBe(
    400,
  );
  const approved = await send(authorize, input);
  expect(approved.status, await approved.clone().text()).toBe(200);
  const key = { authorizationCode: input.authorizationCode };
  const mcp = async (method: string, params: object) => {
    const response = await app.request(origin + base + "/agent/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = await response.text();
    expect(response.status, body).toBe(200);
    const content = body.startsWith("{")
      ? body
      : body
          .split("\n")
          .find((line) => line.startsWith("data:"))
          ?.slice(5);
    expect(content).toBeTruthy();
    return JSON.parse(content!).result;
  };
  const call = (name: string, args: object) =>
    mcp("tools/call", { name, arguments: args });
  const instructions = (await call("get_quote_instructions", {}))
    .structuredContent;
  expect(instructions).toMatchObject({ simulated: true });
  expect(instructions.instructions.join(" ")).toMatch(/simulation/i);
  const tools = (await mcp("tools/list", {})).tools;
  expect(tools[1].annotations.openWorldHint).toBe(false);
  expect(
    (
      await call("request_authorized_quote", {
        ...key,
        consent: true,
        name: "replacement",
      })
    ).isError,
  ).toBe(true);
  expect((await send(base + "/agent/quote", key)).status).toBe(400);
  const claim = await send(base + "/agent/quote", { ...key, consent: true });
  expect(claim.status, await claim.clone().text()).toBe(200);
  const result = (await claim.json()) as {
    simulated: boolean;
    state: string;
    prices: Array<Record<string, unknown>>;
    unavailable: number;
  };
  expect(result).toMatchObject({
    state: "complete",
    simulated: true,
    unavailable: 0,
  });
  expect(result.prices.length).toBeGreaterThan(0);
  for (const price of result.prices) {
    expect(Object.keys(price).sort()).toEqual([
      "currency",
      "premium",
      "product",
      "provider",
    ]);
    expect(price.currency).toBe("COP");
    expect(price.premium).toBeGreaterThan(0);
  }
  expect(await (await send(base + "/agent/status", key)).json()).toEqual(
    result,
  );
  expect(
    await (await send(base + "/agent/quote", { ...key, consent: true })).json(),
  ).toEqual(result);
  expect((await call("get_quote_status", key)).structuredContent).toEqual(
    result,
  );
  expect(
    (await call("request_authorized_quote", { ...key, consent: true }))
      .structuredContent,
  ).toEqual(result);
  for (const fn of Object.values(quote)) expect(fn).not.toHaveBeenCalled();
  await expectNoRecords();
});

it("rejects personal fields, invalid choices, and other operations before invoking any provider", async () => {
  const { app, send, quote, verify } = setup();
  for (const values of [
    { ...submission().values, email: "person@example.test" },
    { ...submission().values, name: "Private Person" },
    { ...submission().values, vehicle: "arbitrary" },
    { ...submission().values, protection: "unapproved" },
  ]) {
    const input = { ...submission(), values };
    expect((await send(base, input)).status).toBe(422);
    expect(
      (
        await send(base + "/agent/authorize", {
          ...input,
          authorizationCode: createPublicLinkToken(),
          consent: true,
        })
      ).status,
    ).toBe(422);
  }
  expect(
    (await send(base + "/vehicle-lookup", { plate: "TESTCAR" })).status,
  ).not.toBe(200);
  expect(
    (await app.request(origin + base + "/cities?search=bogota")).status,
  ).not.toBe(200);
  expect(verify).not.toHaveBeenCalled();
  for (const fn of Object.values(quote)) expect(fn).not.toHaveBeenCalled();
  await expectNoRecords();
});

it("fails closed for disabled, mismatched, malformed or non-Preview trial fixtures", async () => {
  const { app, send, quote } = setup();
  const checkUnavailable = async () => {
    expect((await app.request(origin + base)).status).not.toBe(200);
    expect((await send(base, submission())).status).not.toBe(200);
    expect(
      (
        await send(base + "/agent/authorize", {
          ...submission(),
          authorizationCode: createPublicLinkToken(),
          consent: true,
        })
      ).status,
    ).not.toBe(200);
  };
  await env.DB.prepare(
    "UPDATE studio_extension_installations SET enabled=0 WHERE tenant_id=? AND id=?",
  )
    .bind(tenant, pluginId)
    .run();
  await checkUnavailable();
  await env.DB.prepare(
    "UPDATE studio_extension_installations SET enabled=1,version='2.5.0' WHERE tenant_id=? AND id=?",
  )
    .bind(tenant, pluginId)
    .run();
  await checkUnavailable();
  await env.DB.prepare(
    "UPDATE studio_extension_installations SET version=? WHERE tenant_id=? AND id=?",
  )
    .bind(version, tenant, pluginId)
    .run();
  for (const snapshot of [
    { ...marker, tenant: "tenant:123" },
    { ...marker, pluginId: "other.quotes" },
    { ...marker, pluginVersion: "9.9.9" },
    { ...marker, previewTrial: "true" },
    { ...marker, version: 2 },
  ]) {
    await env.DB.prepare("UPDATE public_forms SET snapshot=? WHERE id=?")
      .bind(JSON.stringify(snapshot), id)
      .run();
    await checkUnavailable();
  }
  await env.DB.prepare("UPDATE public_forms SET snapshot=? WHERE id=?")
    .bind(JSON.stringify(marker), id)
    .run();
  const other = setup("https://forms.example.test");
  expect(
    (await other.app.request("https://forms.example.test" + base)).status,
  ).not.toBe(200);
  expect((await other.send(base, submission())).status).not.toBe(200);
  for (const fn of Object.values(quote)) expect(fn).not.toHaveBeenCalled();
  for (const fn of Object.values(other.quote))
    expect(fn).not.toHaveBeenCalled();
  await expectNoRecords();
});

it("keeps trial tools off the tenant MCP server while allowing a direct assistant handoff", async () => {
  const { app } = setup();
  expect(await publicCoreTools(env.DB, tenant, origin)).toEqual([]);
  expect((await app.request(origin + base + "/agent")).status).toBe(200);
  await env.DB.prepare("UPDATE public_forms SET snapshot=? WHERE id=?")
    .bind(JSON.stringify({ ...marker, previewTrial: false }), id)
    .run();
  expect(await publicCoreTools(env.DB, tenant, origin)).toEqual([]);
  expect((await app.request(origin + base + "/agent")).status).toBe(404);
});
