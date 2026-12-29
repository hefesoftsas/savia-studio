import { env } from "cloudflare:workers";
import { makeConfig } from "@savia/studio-shared/metadata";
import { HTTPException } from "hono/http-exception";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { purgeExpiredQuoteAuthorizations } from "../src/public-forms/agent-cleanup";
import type {
  PublicFormOptions,
  PublicQuoteAdapter,
} from "../src/public-forms/service";
import { createPublicLinkToken } from "../src/public-links/lifecycle";
import {
  platformAdministratorAuthenticator,
  agencyMemberAuthenticator,
} from "./auth-fixtures";
import { seedTenantAgency } from "./tenant-fixtures";
import { createTestApp } from "./test-app";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([a], [b]) => a.localeCompare(b));
const origin = "https://forms.savia.test";
const objectName = "quote_test";
const directory = "/api/public/quoters";
const catalog = directory + "/catalog.json";
const tenantId = 910201;
beforeAll(async () => {
  for (const [, sql] of migrations)
    for (const statement of sql.split("--> statement-breakpoint")) {
      const normalized = statement
        .replace(/^--.*$/gm, "")
        .replace(/\s+/g, " ")
        .trim();
      if (normalized) await env.DB.exec(normalized);
    }
  for (const id of [tenantId, tenantId + 1]) {
    await seedTenantAgency(env.DB, id);
    await env.DB.prepare(
      "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES(?,?,?,?,?)",
    )
      .bind(
        "tenant:" + id,
        objectName,
        "Private label",
        "Private description",
        JSON.stringify(
          makeConfig({
            name: { type: "Textbox", label: "Name", required: true },
          }),
        ),
      )
      .run();
  }
});

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM public_form_submissions"),
    env.DB.prepare("DELETE FROM public_forms"),
    env.DB.prepare("UPDATE tenants SET is_active=1 WHERE id=?").bind(tenantId),
  ]);
});

type Link = {
  id: string;
  token: string;
  url: string;
  agentUrl: string;
  agentMcpUrl: string;
  directoryUrl?: string;
};
function setup(options: PublicFormOptions = {}) {
  let challenge = "";
  const verify = vi.fn(async () =>
    Response.json({
      success: true,
      hostname: "forms.savia.test",
      action: "public_submit",
      cdata: challenge,
    }),
  );
  const execute = vi.fn<PublicQuoteAdapter["execute"]>(async () => ({
    quotes: [
      {
        provider: "Example",
        product: "Plan A",
        premiumTotal: 400,
        currency: "COP",
        internalNotes: "PRIVATE-BACKEND",
        privateReceipt: "INTERNAL-REFERENCE",
      },
      { provider: "No price", product: "Plan B", currency: "COP" },
      {
        provider: "Preview",
        product: "Simulated",
        currency: "COP",
        premiumTotal: 13,
        simulated: true,
      },
      {
        provider: "Stale",
        product: "Expired",
        currency: "COP",
        premiumTotal: 25,
        expiresAt: "2000-01-01T00:00:00Z",
      },
    ],
    unavailable: 1,
    document: "PRIVATE-DOCUMENT",
  }));
  const available = vi.fn<NonNullable<PublicQuoteAdapter["assertAvailable"]>>(
    async () => {},
  );
  const quote: PublicQuoteAdapter = {
    publish: async ({ tenant }) => ({
      fields: [{ name: "name", type: "text", label: "Name", required: true }],
      snapshot: { tenant, connectionId: "PRIVATE-CONNECTION" },
    }),
    validate: async ({ values }) => ({ name: String(values.name).trim() }),
    execute,
    assertAvailable: available,
    quoteStatus: async () => ({ items: [] }),
  };
  const publicForms = {
    quote,
    publicOrigin: origin,
    siteKey: "configured-site-key",
    secretKey: "configured-secret-key",
    fetch: verify as typeof fetch,
    ...options,
  };
  const app = createTestApp({
    publicForms,
    auth: platformAdministratorAuthenticator(),
  });
  const send = (
    url: string,
    body: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.request(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  async function publish(patch: Record<string, unknown> = {}) {
    const response = await send("/v1/public-forms", {
      tenantId,
      objectName,
      kind: "quote",
      returnResult: true,
      publicTitle: "Agency North",
      agentEnabled: true,
      ...patch,
    });
    expect(response.status, await response.clone().text()).toBe(201);
    const link = ((await response.json()) as { data: Link }).data;
    challenge = link.id;
    return link;
  }
  const mcp = async (link: Link, method: string, params = {}) => {
    const response = await send(
      link.agentMcpUrl,
      { jsonrpc: "2.0", id: 1, method, params },
      { accept: "application/json, text/event-stream" },
    );
    const text = await response.text();
    expect(response.status, text).toBe(200);
    const content = text.startsWith("{")
      ? text
      : text
          .split("\n")
          .find((line) => line.startsWith("data:"))
          ?.slice(5);
    expect(content, text).toBeTruthy();
    return JSON.parse(content!).result;
  };
  return { app, send, publish, execute, verify, available, mcp, publicForms };
}
function authorization() {
  return {
    token: crypto.randomUUID(),
    submissionId: crypto.randomUUID(),
    authorizationCode: createPublicLinkToken(),
    consent: true,
    values: { name: "PRIVATE-CUSTOMER" },
  };
}
function keyOf(input: ReturnType<typeof authorization>) {
  return { authorizationCode: input.authorizationCode };
}
const priceResult = {
  state: "complete",
  prices: [
    { provider: "Example", product: "Plan A", premium: 400, currency: "COP" },
  ],
  unavailable: 4,
};

it("requires administrator opt-in, price results and a deliberate listing title", async () => {
  const { publicForms, app, publish, send } = setup();
  const link = await publish({
    agentEnabled: undefined,
    publicTitle: undefined,
  });
  expect(link).not.toHaveProperty("agentUrl");
  expect(
    (await app.request("/api/public/forms/" + link.token)).headers.get("Link"),
  ).toBeNull();
  expect(
    (await app.request("/api/public/forms/" + link.token + "/agent")).status,
  ).toBe(404);
  const plain = { tenantId, objectName, kind: "quote", returnResult: true };
  for (const patch of [
    { kind: "record", agentEnabled: true },
    { kind: "record", publicTitle: "Not a quote" },
    { agentEnabled: true, returnResult: false },
    { discoverable: true },
    { agentEnabled: true, discoverable: true },
    { publicTitle: "   " },
    { publicTitle: "<script>" },
    { publicTitle: "\tHidden prefix" },
    { publicTitle: "Hidden\u200bformatting" },
    { publicTitle: "Hidden\u0085control" },
  ])
    expect([400, 422]).toContain(
      (await send("/v1/public-forms", { ...plain, ...patch })).status,
    );
  const member = createTestApp({
    publicForms,
    auth: agencyMemberAuthenticator(),
  });
  expect(
    (
      await member.request("/v1/public-forms", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...plain, agentEnabled: true }),
      })
    ).status,
  ).toBe(403);
  expect(await (await app.request(catalog)).json()).toMatchObject({
    items: [],
  });
});

it("serves an escaped, opt-in directory, a filterable JSON catalog and a private handoff descriptor", async () => {
  const { app, publish, available } = setup();
  const privateLink = await publish();
  const listed = await publish({
    discoverable: true,
    publicTitle: "  Atlas & Co  ",
  });
  expect(listed.directoryUrl).toBe(origin + directory);
  expect(privateLink).not.toHaveProperty("directoryUrl");
  const page = await app.request(directory);
  expect(page.status).toBe(200);
  expect(page.headers.get("Link")).toContain(catalog);
  expect(page.headers.get("Cache-Control")).toBe("no-store");
  const html = await page.text();
  expect(html).toContain("Atlas &amp; Co");
  expect(html).toContain(listed.url);
  expect(html).not.toContain(privateLink.token);
  expect(await (await app.request("/llms.txt")).text()).toContain(
    origin + catalog,
  );
  const data = (await (await app.request(catalog + "?q=ATLAS")).json()) as any;
  expect(data.items).toEqual([
    {
      title: "Atlas & Co",
      url: listed.url,
      handoffUrl: listed.url + "?agent=1",
      agentUrl: listed.agentUrl,
      agentMcpUrl: listed.agentMcpUrl,
      expiresAt: null,
    },
  ]);
  expect(await (await app.request(catalog + "?q=%25")).json()).toMatchObject({
    items: [],
  });
  available.mockResolvedValueOnce({ vehicleLookupEnabled: false });
  const definition = await app.request(
    "/api/public/forms/" + privateLink.token,
  );
  expect(definition.headers.get("Link")).toContain(
    "<" + privateLink.agentUrl + ">",
  );
  expect(await definition.json()).toMatchObject({
    agentEnabled: true,
    agentUrl: privateLink.agentUrl,
    vehicleLookupEnabled: false,
  });
  const descriptor = await app.request(privateLink.agentUrl);
  expect(descriptor.headers.get("X-Robots-Tag")).toContain("noindex");
  expect(await descriptor.json()).toMatchObject({
    handoffUrl: privateLink.url + "?agent=1",
    mcp: { url: privateLink.agentMcpUrl, transport: "streamable-http" },
    operations: {
      request_authorized_quote: {
        method: "POST",
        url: privateLink.agentUrl + "/quote",
      },
    },
  });
  expect(JSON.stringify(data)).not.toMatch(
    /Private description|PRIVATE-CONNECTION|tenant:|objectName/,
  );
  available.mockRejectedValue(new HTTPException(409));
  expect(await (await app.request(catalog)).json()).toMatchObject({
    items: [],
  });
  expect((await app.request(listed.agentUrl)).status).toBe(409);
});

it("paginates only advertised quote titles, preserves searches and removes withdrawn forms", async () => {
  const { app, publish } = setup();
  const links: Link[] = [];
  for (let i = 0; i < 9; i++) {
    links.push(
      await publish({
        tenantId: tenantId + (i % 2),
        publicTitle: "Cars " + i,
        discoverable: true,
      }),
    );
  }
  const unlisted = await publish({ publicTitle: "Cars private" });
  await publish({ publicTitle: "Other", discoverable: true });
  const first = await app.request(catalog + "?q=Cars&lang=pt");
  const page = (await first.json()) as {
    items: Array<{ url: string }>;
    next: string;
    previous: null;
  };
  expect(page.previous).toBeNull();
  expect(page.items.map(({ url }) => url)).toEqual(
    links.slice(0, 8).map((link) => link.url),
  );
  expect(new URL(page.next).searchParams.get("lang")).toBe("pt");
  expect(new URL(page.next).searchParams.get("q")).toBe("Cars");
  const second = (await (await app.request(page.next)).json()) as {
    items: Array<{ url: string }>;
    next: null;
    previous: string;
  };
  expect(second.items.map(({ url }) => url)).toEqual([links[8].url]);
  expect(second.next).toBeNull();
  expect(new URL(second.previous).searchParams.get("q")).toBe("Cars");
  expect(JSON.stringify([page, second])).not.toContain(unlisted.token);
  expect((await app.request(catalog + "?page=0")).status).toBe(400);
  expect((await app.request(directory + "?lang=de")).status).toBe(400);
  expect(
    (await app.request(directory + "?lang=pt&q=Cars")).headers.get(
      "Content-Security-Policy",
    ),
  ).toContain("frame-ancestors 'none'");
  const revoked = await app.request("/v1/public-forms/" + links[0].id, {
    method: "DELETE",
  });
  expect(revoked.status).toBe(200);
  const refreshed = (await (await app.request(catalog + "?q=Cars")).json()) as {
    items: Array<{ url: string }>;
    next: null;
  };
  expect(refreshed.items.map(({ url }) => url)).toEqual(
    links.slice(1).map((link) => link.url),
  );
  expect(refreshed.next).toBeNull();
});

it("rejects oversized instructions and never runs providers from a discovery request", async () => {
  const { app, publish, send, execute, verify } = setup();
  const link = await publish({ discoverable: true });
  const oversized = "x".repeat(33_000);
  for (const url of [
    link.agentUrl + "/authorize",
    link.agentUrl + "/quote",
    link.agentMcpUrl,
  ]) {
    const response = await send(url, { payload: oversized });
    expect(response.status).toBe(413);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  }
  expect((await app.request(link.agentMcpUrl)).status).toBe(405);
  expect((await app.request(link.agentUrl)).status).toBe(200);
  expect(verify).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
});

it("reserves only after consent, validation and verification, seals submitted data and recovers retries", async () => {
  const { app, send, publish, verify, execute } = setup();
  const link = await publish({ dailyLimit: 1 });
  const input = authorization();
  const endpoint = link.agentUrl + "/authorize";
  expect((await send(endpoint, { ...input, consent: false })).status).toBe(400);
  expect(
    (
      await send(endpoint, {
        ...input,
        values: { ...input.values, provider: "unapproved" },
      })
    ).status,
  ).toBe(422);
  expect(verify).not.toHaveBeenCalled();
  verify.mockResolvedValueOnce(Response.json({ success: false }));
  expect((await send(endpoint, authorization())).status).toBe(403);
  const first = await send(endpoint, input);
  expect(first.status, await first.clone().text()).toBe(200);
  const receipt = (await first.json()) as any;
  expect(receipt).toMatchObject({
    ...keyOf(input),
    agentUrl: link.agentUrl,
    agentMcpUrl: link.agentMcpUrl,
  });
  expect(Date.parse(receipt.expiresAt) - Date.now()).toBeLessThanOrEqual(
    900000,
  );
  expect(await (await send(endpoint, input)).json()).toEqual(receipt);
  expect(verify).toHaveBeenCalledTimes(2);
  expect(
    (
      await send(endpoint, {
        ...input,
        authorizationCode: createPublicLinkToken(),
      })
    ).status,
  ).toBe(409);
  const record = await env.DB.prepare(
    "SELECT * FROM public_form_submissions WHERE form_id=?",
  )
    .bind(link.id)
    .first();
  expect(record?.agent_payload).toBeTruthy();
  expect(JSON.stringify(record)).not.toContain(input.authorizationCode);
  expect(JSON.stringify(record)).not.toContain("PRIVATE-CUSTOMER");
  expect(execute).not.toHaveBeenCalled();
  const more = await send(endpoint, authorization());
  expect(more.status).toBe(429);
  expect(more.headers.get("Retry-After")).toBeTruthy();
  const { authorizationCode, consent, ...manual } = input;
  expect((await send("/api/public/forms/" + link.token, manual)).status).toBe(
    409,
  );
  expect(
    await (
      await app.request(
        "/api/public/forms/" + link.token + "/status/" + input.submissionId,
      )
    ).json(),
  ).toEqual({ state: "ready" });
});

it("limits a code to the chosen form and tenant and executes at most once across concurrent requests", async () => {
  const { app, send, publish, execute } = setup();
  const other = await publish({ tenantId: tenantId + 1 });
  const sibling = await publish();
  const link = await publish();
  const input = authorization();
  expect((await send(link.agentUrl + "/authorize", input)).status).toBe(200);
  const request = { ...keyOf(input), consent: true };
  for (const form of [other, sibling])
    expect((await send(form.agentUrl + "/quote", request)).status).toBe(404);
  expect((await send(link.agentUrl + "/quote", keyOf(input))).status).toBe(400);
  expect(
    (await send(link.agentUrl + "/quote", { ...request, values: {} })).status,
  ).toBe(400);
  const run = async () =>
    (await send(link.agentUrl + "/quote", request)).json();
  const results = await Promise.all([run(), run()]);
  expect(results).toContainEqual(priceResult);
  expect(await run()).toEqual(priceResult);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledWith(
    expect.objectContaining({
      tenantId,
      submissionId: input.submissionId,
      values: input.values,
      returnResult: true,
    }),
  );
  const status = await send(link.agentUrl + "/status", keyOf(input));
  expect(await status.json()).toEqual(priceResult);
  const receipt = await app.request(
    "/api/public/forms/" + link.token + "/status/" + input.submissionId,
  );
  expect(await receipt.json()).toMatchObject({
    state: "complete",
    receipt: { ok: true },
  });
  expect(
    await env.DB.prepare(
      "SELECT agent_payload FROM public_form_submissions WHERE form_id=?",
    )
      .bind(link.id)
      .first(),
  ).toEqual({ agent_payload: null });
});

it("clears expired grants after verification even without a maintenance schedule", async () => {
  const { publish, send, execute } = setup();
  const grant = async (id: number) => {
    const link = await publish({ tenantId: id });
    const input = authorization();
    expect((await send(link.agentUrl + "/authorize", input)).status).toBe(200);
    return link;
  };
  const expired = await grant(tenantId);
  const other = await grant(tenantId + 1);
  await env.DB.prepare(
    "UPDATE public_form_submissions SET agent_expires_at='2001-01-01' WHERE form_id IN (?,?)",
  )
    .bind(expired.id, other.id)
    .run();
  const active = await grant(tenantId);
  const payload = async (link: Link) =>
    env.DB.prepare(
      "SELECT state, agent_payload IS NULL AS cleared FROM public_form_submissions WHERE form_id=?",
    )
      .bind(link.id)
      .first();
  expect(await payload(expired)).toEqual({ state: "failed", cleared: 1 });
  expect(await payload(other)).toEqual({ state: "reserved", cleared: 0 });
  expect(await payload(active)).toEqual({ state: "reserved", cleared: 0 });
  expect(execute).not.toHaveBeenCalled();
});

it("cancels before use and invalidates waiting codes on expiry, revocation and organization suspension", async () => {
  const { app, send, publish, execute } = setup();
  for (const type of ["cancel", "expire", "revoke", "suspend"]) {
    const link = await publish({ discoverable: true });
    const input = authorization();
    const key = keyOf(input);
    await send(link.agentUrl + "/authorize", input);
    if (type === "cancel") {
      expect(await (await send(link.agentUrl + "/cancel", key)).json()).toEqual(
        { state: "cancelled" },
      );
      expect(
        await (
          await send(link.agentUrl + "/quote", { ...key, consent: true })
        ).json(),
      ).toEqual({ state: "cancelled" });
    } else {
      if (type === "expire") {
        await env.DB.prepare(
          "UPDATE public_form_submissions SET agent_expires_at='2001-01-01' WHERE form_id=?",
        )
          .bind(link.id)
          .run();
        await purgeExpiredQuoteAuthorizations(env.DB);
      }
      if (type === "revoke")
        expect(
          (
            await app.request("/v1/public-forms/" + link.id, {
              method: "DELETE",
            })
          ).status,
        ).toBe(200);
      if (type === "suspend")
        await env.DB.prepare("UPDATE tenants SET is_active=0 WHERE id=?")
          .bind(tenantId)
          .run();
      expect(
        (await send(link.agentUrl + "/quote", { ...key, consent: true }))
          .status,
      ).toBe(404);
      if (type !== "expire")
        expect(await (await app.request(catalog)).text()).not.toContain(
          link.token,
        );
    }
    if (type !== "suspend")
      expect(
        await env.DB.prepare(
          "SELECT agent_payload FROM public_form_submissions WHERE form_id=?",
        )
          .bind(link.id)
          .first(),
      ).toEqual({ agent_payload: null });
  }
  expect(execute).not.toHaveBeenCalled();
});

it("offers only the scoped MCP tools and returns the same authorized price projection as JSON", async () => {
  const { publish, mcp, send, execute } = setup();
  const link = await publish();
  const { tools } = await mcp(link, "tools/list");
  expect(tools.map((tool: any) => tool.name)).toEqual([
    "get_quote_instructions",
    "request_authorized_quote",
    "get_quote_status",
  ]);
  expect(tools[1].annotations).toMatchObject({
    readOnlyHint: false,
    idempotentHint: true,
  });
  const call = (name: string, args: object) =>
    mcp(link, "tools/call", { name, arguments: args });
  expect(
    (await call("get_quote_instructions", {})).structuredContent.handoffUrl,
  ).toBe(link.url + "?agent=1");
  expect((await call("create_record", {})).isError).toBe(true);
  const input = authorization();
  await send(link.agentUrl + "/authorize", input);
  expect((await call("request_authorized_quote", keyOf(input))).isError).toBe(
    true,
  );
  expect(
    (
      await call("request_authorized_quote", {
        ...keyOf(input),
        consent: true,
        name: "replaced",
      })
    ).isError,
  ).toBe(true);
  expect(execute).not.toHaveBeenCalled();
  const result = await call("request_authorized_quote", {
    ...keyOf(input),
    consent: true,
  });
  expect(result.structuredContent).toEqual(priceResult);
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE-|INTERNAL-/);
  expect(JSON.stringify(result)).not.toContain(input.authorizationCode);
  expect(JSON.stringify(result)).not.toContain(input.submissionId);
  expect(
    (await call("get_quote_status", keyOf(input))).structuredContent,
  ).toEqual(priceResult);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(
    (await send(link.agentMcpUrl, {}, { origin: "https://attacker.invalid" }))
      .status,
  ).toBe(403);
});

it("does not repeat failed executions or expose provider failures and enforces public rate limits", async () => {
  const { publish, send, execute } = setup();
  const link = await publish();
  const input = authorization();
  await send(link.agentUrl + "/authorize", input);
  execute.mockRejectedValue(new Error("PRIVATE_FAILURE"));
  for (let retry = 0; retry < 2; retry++) {
    const result = await send(link.agentUrl + "/quote", {
      ...keyOf(input),
      consent: true,
    });
    expect(await result.json()).toEqual({ state: "failed" });
  }
  expect(execute).toHaveBeenCalledTimes(1);
  const limited = setup({
    rateLimiter: { limit: async () => ({ success: false }) },
  });
  for (const url of [directory, catalog, link.agentUrl, link.agentMcpUrl])
    expect((await limited.app.request(url)).status).toBe(429);
});
