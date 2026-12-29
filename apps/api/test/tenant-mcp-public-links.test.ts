import { OpenAPIHono } from "@hono/zod-openapi";
import {
  registerPublicFormRoutes,
  type PublicFormsOptions as PublicFormOptions,
} from "../src/public-forms/routes";
import {
  comparisonOperation,
  readComparison,
} from "../src/tenant-mcp/quote-comparison";
import { env } from "cloudflare:workers";
import { makeConfig } from "@savia/studio-shared/metadata";
import { expect, it, vi } from "vitest";
import { publishPublicForm } from "../src/public-forms/service";
import {
  publishQuoteReport,
  revokeQuoteLink,
} from "../src/public-quotes/service";
import { fixture, publicMcp, base } from "./tenant-mcp-fixture";

async function report(tenantId: number, provider: string) {
  return publishQuoteReport(env.DB, {
    tenantId,
    actionId: crypto.randomUUID(),
    quoteId: "internal-id",
    createdBy: "admin",
    publicOrigin: base,
    report: {
      version: 1,
      reference: "not-needed-for-comparison",
      createdAt: new Date().toISOString(),
      proposals: [
        {
          id: "premium",
          provider,
          product: "Complete",
          state: "priced",
          premium: 250000,
          currency: "COP",
        },
        {
          id: "cheaper",
          provider,
          product: "Basic",
          state: "priced",
          premium: 125000,
          currency: "COP",
        },
        {
          id: "pending",
          provider: "Pending provider",
          product: "Pending",
          state: "unpriced",
          currency: "COP",
        },
      ],
    },
  });
}

it("hands off only the selected form and compares only active, explicitly shared reports for this tenant", async () => {
  const objectName = "quote_requests";
  await env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES(?,?,?,?,?)",
  )
    .bind(
      "tenant:9471",
      objectName,
      "Vehicle quotes",
      "Private details belong in the form",
      JSON.stringify(
        makeConfig({
          name: { type: "Textbox", label: "Name", required: true },
        }),
      ),
    )
    .run();
  const execute = vi.fn(async () => ({}));
  const form = await publishPublicForm(
    env.DB,
    {
      publicOrigin: base,
      siteKey: "test-site",
      secretKey: "test-secret",
      quote: {
        publish: async () => ({
          fields: [
            { name: "name", label: "Name", type: "text", required: true },
          ],
          snapshot: { private: "provider-secret" },
        }),
        validate: async ({ values }) => values,
        execute,
      },
    },
    "admin",
    {
      tenantId: 9471,
      objectName,
      kind: "quote",
      dailyLimit: 1,
      returnResult: true,
    },
  );
  const own = await report(9471, "Local provider");
  const other = await report(9472, "Other provider");
  const { admin } = fixture("admin", true);
  const { data } = (await (await admin()).json()) as any;
  expect(JSON.stringify(data.operations)).not.toContain(form.token);
  const open = data.operations.find(
    (tool: any) => tool.id === "public:form:" + form.id + ":read",
  );
  const compare = data.operations.find(
    (tool: any) => tool.id === "public:quotes:compare-shared-report:read",
  );
  expect([open.public, compare.public]).toEqual([true, true]);
  const create = await admin("POST", {
    name: "Visitor",
    enabled: true,
    access: "public",
    operations: [open.id, compare.id],
    toolAliases: {
      [open.id]: "Cotizar mi vehículo",
      [compare.id]: "Comparar mis seguros",
    },
  });
  expect(create.status, await create.clone().text()).toBe(200);
  const url = base + "/mcp/" + ((await create.json()) as any).data.id;
  const run = async (name: string, args: object) =>
    (await publicMcp(url, "tools/call", { name, arguments: args })).text;
  const list = (await publicMcp(url, "tools/list")).text;
  expect(list).toContain("Vehicle quotes");
  expect(list).toContain("cotizar_mi_vehiculo");
  expect(list).toContain("Cotizar mi vehículo");
  expect(list).toContain("comparar_mis_seguros");
  expect(list).toContain("Comparar mis seguros");
  expect(list).toContain("No solicites datos personales");
  expect(list).not.toContain(open.name);
  expect(list).not.toContain(compare.name);
  for (const value of [form.token, own.url, other.url, "provider-secret"])
    expect(list).not.toContain(value);
  const link = await run(open.name, {});
  expect(link).toContain(form.url);
  expect(await run("cotizar_mi_vehiculo", {})).toContain(form.url);
  expect(link).not.toContain("provider-secret");
  expect(await run(open.name, { name: "Ada" })).toContain(
    "Invalid tool arguments",
  );
  expect(execute).not.toHaveBeenCalled();
  const check = (reportUrl: string, consent = true) =>
    run("comparar_mis_seguros", { reportUrl, consent });
  const prices = await check(own.url);
  expect(prices).toContain("Local provider");
  expect(
    await run(compare.name, { reportUrl: own.url, consent: true }),
  ).toContain("Local provider");
  expect(prices.indexOf("125000")).toBeGreaterThan(0);
  expect(prices.indexOf("125000")).toBeLessThan(prices.indexOf("250000"));
  for (const privateValue of [
    "not-needed-for-comparison",
    "Pending provider",
    own.url,
    "internal-id",
  ])
    expect(prices).not.toContain(privateValue);
  for (const foreign of [
    other.url,
    own.url.replace("savia.test", "foreign.test"),
    own.url + "?access=1",
    own.url + "#extra",
  ]) {
    const declined = await check(foreign);
    expect(declined).toContain("isError");
    expect(declined).not.toContain("provider");
  }
  expect(await check(own.url, false)).toContain("isError");
  await revokeQuoteLink(env.DB, 9471, own.id);
  expect(await check(own.url)).toContain("isError");
  const expired = await report(9471, "Expired");
  await env.DB.prepare("UPDATE public_quote_links SET expires_at=? WHERE id=?")
    .bind("2001-01-01T00:00:00.000Z", expired.id)
    .run();
  expect(await check(expired.url)).toContain("isError");
  await env.DB.prepare("UPDATE public_forms SET revoked_at=? WHERE id=?")
    .bind(new Date().toISOString(), form.id)
    .run();
  expect(await run(open.name, {})).toContain("Tool unavailable");
  expect(await run("cotizar_mi_vehiculo", {})).toContain("Tool unavailable");
  expect((await publicMcp(url, "tools/list")).text).not.toContain(
    "Vehicle quotes",
  );
});

it("shares a completed quote by consent, with a price-only capability bound to its tenant, form and expiry", async () => {
  const objectName = "quote_receipts";
  const options: PublicFormOptions = {
    publicOrigin: base,
    siteKey: "test",
    secretKey: "test",
    quote: {
      publish: async () => ({
        fields: [{ name: "name", label: "Name", type: "text", required: true }],
        snapshot: {},
      }),
      validate: async ({ values }) => values,
      execute: vi.fn(),
    },
  };
  const routes = new OpenAPIHono();
  registerPublicFormRoutes(routes, env.DB, options);
  const build = async (tenantId: number, returnResult = true) => {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO studio_objects(tenant_id,name,label,description,config) VALUES(?,?,?,?,?)",
    )
      .bind(
        "tenant:" + tenantId,
        objectName,
        "Motor quote",
        "",
        JSON.stringify(
          makeConfig({
            name: { type: "Textbox", label: "Name", required: true },
          }),
        ),
      )
      .run();
    return publishPublicForm(env.DB, options, "admin", {
      tenantId,
      objectName,
      kind: "quote",
      dailyLimit: 10,
      returnResult,
    });
  };
  const form = await build(9471),
    sibling = await build(9471),
    withheld = await build(9471, false),
    foreign = await build(9472);
  const path = "/api/public/forms/" + form.token;
  const submissionId = crypto.randomUUID();
  const issue = (
    id: string = submissionId,
    consent: boolean = true,
    token: string = form.token,
  ) =>
    routes.request(base + "/api/public/forms/" + token + "/mcp-comparison", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ submissionId: id, consent }),
    });
  const definition = async () =>
    (await (await routes.request(base + path)).json()) as any;
  const { admin } = fixture("admin", true);
  const catalog = ((await (await admin()).json()) as any).data.operations;
  const find = (id: string) =>
    catalog.find((op: any) => op.id === comparisonOperation(id));
  const compare = find(form.id),
    other = find(sibling.id);
  expect(compare.public).toBe(true);
  expect(find(withheld.id)).toBeUndefined();
  expect(find(foreign.id)).toBeUndefined();
  expect((await definition()).mcpComparison).toBeUndefined();
  expect((await issue()).status).toBe(404);
  const created = await admin("POST", {
    name: "Price comparison",
    enabled: true,
    access: "public",
    operations: [compare.id, other.id],
  });
  expect(created.status).toBe(200);
  const serverId = ((await created.json()) as any).data.id;
  const url = base + "/mcp/" + serverId;
  const call = async (code: string, consent = true, name = compare.name) =>
    (await publicMcp(url, "tools/call", { name, arguments: { code, consent } }))
      .text;
  expect((await definition()).mcpComparison).toBe(true);
  expect((await issue()).status).toBe(404);
  const receipt = {
    ok: true,
    reference: submissionId,
    result: {
      unavailable: 1,
      quotes: [
        {
          provider: "Company A",
          product: "Premium",
          premiumTotal: 473000,
          currency: "COP",
          documentNumber: "123456",
          flowId: "private-flow",
        },
        {
          provider: "Company B",
          product: "Basic",
          premiumTotal: 125000,
          currency: "COP",
          address: "test address",
          internalPrice: 123,
        },
        { provider: "Free", product: "Free", premiumTotal: 0, currency: "COP" },
        {
          provider: "Foreign",
          product: "Mixed currency",
          premiumTotal: 100,
          currency: "USD",
        },
      ],
    },
  };
  await env.DB.prepare(
    "INSERT INTO public_form_submissions(form_id,submission_id,tenant_id,ip_hash,day,fingerprint,captcha_hash,state,response,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
  )
    .bind(
      form.id,
      submissionId,
      "tenant:9471",
      "ip",
      "2026-01-01",
      "fingerprint",
      crypto.randomUUID(),
      "reserved",
      JSON.stringify(receipt),
      new Date().toISOString(),
    )
    .run();
  expect((await issue()).status).toBe(404);
  await env.DB.prepare(
    "UPDATE public_form_submissions SET state='complete' WHERE form_id=?",
  )
    .bind(form.id)
    .run();
  expect((await issue(submissionId, false)).status).toBe(400);
  expect((await issue(submissionId, true, foreign.token)).status).toBe(404);
  expect((await issue(submissionId, true, sibling.token)).status).toBe(404);
  const response = await issue();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const { code, expiresAt } = (await response.json()) as any;
  expect(code).toMatch(/^[a-f0-9]{64}$/);
  expect(Date.parse(expiresAt) - Date.now()).toBeLessThanOrEqual(15 * 60000);
  const stored = await env.DB.prepare(
    "SELECT mcp_comparison_hash FROM public_form_submissions WHERE form_id=?",
  )
    .bind(form.id)
    .first<any>();
  expect(stored.mcp_comparison_hash).toMatch(/^[a-f0-9]{64}$/);
  expect(stored.mcp_comparison_hash).not.toEqual(code);
  expect(await call(stored.mcp_comparison_hash)).toContain("isError");
  expect(await call(code, false)).toContain("isError");
  expect(await call(code, true, other.name)).toContain("isError");
  await expect(
    readComparison(env.DB, "tenant:9472", form.id, code, true),
  ).rejects.toThrow();
  const compared = await call(code);
  expect(compared).toContain("Company A");
  expect(compared.indexOf("125000")).toBeLessThan(compared.indexOf("473000"));
  for (const secret of [
    code,
    form.token,
    submissionId,
    "test address",
    "123456",
    "internalPrice",
    "private-flow",
    "Mixed currency",
    "Free",
  ])
    expect(compared).not.toContain(secret);
  const next = (await (await issue()).json()) as any;
  expect(next.code).not.toBe(code);
  expect(await call(code)).toContain("isError");
  await env.DB.prepare(
    "UPDATE public_form_submissions SET mcp_comparison_expires_at=? WHERE form_id=?",
  )
    .bind("2000-01-01T00:00:00.000Z", form.id)
    .run();
  expect(await call(next.code)).toContain("isError");
  const last = (await (await issue()).json()) as any;
  await env.DB.prepare("UPDATE tenant_mcp_servers SET enabled=0 WHERE id=?")
    .bind(serverId)
    .run();
  expect((await definition()).mcpComparison).toBeUndefined();
  expect((await issue()).status).toBe(404);
  await expect(
    readComparison(env.DB, "tenant:9471", form.id, last.code, true),
  ).rejects.toThrow();
  await env.DB.prepare("UPDATE tenant_mcp_servers SET enabled=1 WHERE id=?")
    .bind(serverId)
    .run();
  await env.DB.prepare("UPDATE public_forms SET revoked_at=? WHERE id=?")
    .bind(new Date().toISOString(), form.id)
    .run();
  expect(await call(last.code)).toContain("Tool unavailable");
  expect((await issue()).status).toBe(404);
  expect(options.quote?.execute).not.toHaveBeenCalled();
});
