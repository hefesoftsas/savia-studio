import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { execute } from "./runner";
import { getFlow, getVariables, seal } from "./store";
import type { Env, HookResult } from "./env";
import type { Flow, Step } from "./types";

let platform: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;

const TENANT_A = "tenant:101";

async function applyMigrations() {
  for (const migration of readdirSync("migrations")
    .filter((file) => file.endsWith(".sql"))
    .sort()) {
    const statements = readFileSync("migrations/" + migration, "utf8")
      .split(";")
      .map((statement) =>
        statement.replace(/^.*--> statement-breakpoint.*$/gm, ""),
      )
      .filter((statement) => statement.trim());
    for (const statement of statements)
      await platform.env.DB.prepare(statement).run();
  }
}

beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  await applyMigrations();
  (platform.env as unknown as Record<string, unknown>).ENCRYPTION_KEY =
    Buffer.alloc(32, 7).toString("base64");
});

beforeEach(async () => {
  await platform.env.DB.exec(
    "DELETE FROM flow_variables; DELETE FROM flows; DELETE FROM flow_versions; DELETE FROM flow_runs; DELETE FROM folders; DELETE FROM installed_bundles; DELETE FROM tenant_flows; DELETE FROM tenant_flow_variables; DELETE FROM tenant_flow_versions; DELETE FROM tenant_flow_runs; DELETE FROM tenant_folders; DELETE FROM tenant_bundles; DELETE FROM bundle_flow_state; DELETE FROM savia_request_audit; DELETE FROM savia_request_connections;",
  );
  vi.unstubAllGlobals();
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await platform?.dispose();
});

async function seedSecretFlow() {
  await platform.env.DB.prepare("INSERT INTO flows(id,definition) VALUES(?,?)")
    .bind(
      "secret-flow",
      JSON.stringify({
        id: "secret-flow",
        name: "Secret flow",
        description: "",
        steps: [
          {
            id: "s1",
            name: "paso",
            url: "https://provider.test/q",
            method: "GET",
            headers: { "x-api-key": "{{api_key}}" },
            body: "",
            pre: "",
            post: "",
          },
        ],
        input: {},
        variables: [],
        folderPath: "Base",
      }),
    )
    .run();
  await platform.env.DB.prepare(
    "INSERT INTO flow_variables(flow_id,key,value,secret) VALUES(?,?,?,?)",
  )
    .bind("secret-flow", "api_key", await seal(platform.env, "topsecret"), 1)
    .run();
}

async function seedCacheFlow(
  id: string,
  options: {
    method?: string;
    cache?: unknown;
    header?: string;
    kind?: string;
  } = {},
) {
  const method = options.method ?? "GET";
  await platform.env.DB.prepare("INSERT INTO flows(id,definition) VALUES(?,?)")
    .bind(
      id,
      JSON.stringify({
        id,
        name: "Cache flow",
        description: "",
        ...(options.kind ? { kind: options.kind } : {}),
        steps: [
          {
            id: "read",
            name: "read",
            url: "https://provider.test/cacheable",
            method,
            headers: options.header ? { "x-variant": options.header } : {},
            body: method === "GET" || method === "HEAD" ? "" : "{}",
            bodyType: "json",
            pre: "",
            post: "",
            ...(options.cache === undefined ? {} : { cache: options.cache }),
          },
        ],
        input: {},
        variables: [],
        folderPath: "Base",
      }),
    )
    .run();
}

it("sends a DELETE with an empty JSON body without decoding it", async () => {
  await seedCacheFlow("delete-empty-json", { method: "DELETE" });
  const flow = (await getFlow(platform.env, "delete-empty-json", TENANT_A))!;
  flow.steps[0]!.body = "  ";
  const fetchProvider = vi.fn(async (request: Request) => {
    expect(request.method).toBe("DELETE");
    expect(request.body).toBeNull();
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal("fetch", fetchProvider);

  const run = await execute(platform.env, flow, {}, "live", null, TENANT_A);

  expect(fetchProvider).toHaveBeenCalledTimes(1);
  expect(run.status).toBe("success");
  expect(run.steps[0]?.httpStatus).toBe(204);
});

describe("tenant execution secrets", () => {
  it("injects and redacts shared headers only for the selected tenant and approved host", async () => {
    await seedCacheFlow("connected");
    const flow = (await getFlow(platform.env, "connected", TENANT_A))!;
    flow.steps[0].connectionId = "shared";
    const fetcher = vi.fn(async (request: Request) => {
      expect(request.headers.get("x-api-key")).toBe("fixture-secret");
      expect(request.redirect).toBe("manual");
      return Response.json({ echo: "fixture-secret" });
    });
    vi.stubGlobal("fetch", fetcher);
    expect(
      (await execute(platform.env, flow, {}, "mock", null, TENANT_A)).status,
    ).toBe("success");
    await platform.env.DB.prepare(
      "INSERT INTO savia_request_connections(tenant_id,id,name,allowed_hosts,credentials,updated_at) VALUES(?,?,?,?,?,?)",
    )
      .bind(
        TENANT_A,
        "shared",
        "Shared",
        JSON.stringify(["provider.test"]),
        await seal(
          platform.env,
          JSON.stringify({ "x-api-key": "fixture-secret" }),
        ),
        new Date().toISOString(),
      )
      .run();
    const run = await execute(platform.env, flow, {}, "live", null, TENANT_A);
    expect(run.status).toBe("success");
    expect(JSON.stringify(run)).not.toContain("fixture-secret");
    expect(
      (await execute(platform.env, flow, {}, "live", null, "tenant:202"))
        .status,
    ).toBe("failed");
    flow.steps[0].url = "https://other.test/";
    expect(
      (await execute(platform.env, flow, {}, "live", null, TENANT_A)).status,
    ).toBe("failed");
    expect(fetcher).toHaveBeenCalledTimes(1);
  }, 30000);

  it("uses platform secrets live in tenant scope and redacts them", async () => {
    await seedSecretFlow();
    const seen: Array<{ url: string; headers: Record<string, string> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (request: unknown, init?: { headers?: unknown }) => {
        const requestHeaders: Record<string, string> = {};
        if (request instanceof Request)
          request.headers.forEach((value, key) => {
            requestHeaders[key] = value;
          });
        else Object.assign(requestHeaders, init?.headers);
        seen.push({
          url: request instanceof Request ? request.url : String(request),
          headers: { ...requestHeaders },
        });
        return Response.json({ echo: "topsecret", ok: true });
      }),
    );
    const flow = (await getFlow(platform.env, "secret-flow", TENANT_A))!;
    const run = await execute(platform.env, flow, {}, "live", null, TENANT_A);

    expect(run.status).toBe("success");
    // The platform secret reached the provider in tenant scope.
    expect(seen).toHaveLength(1);
    expect(seen[0]!.headers["x-api-key"]).toBe("topsecret");
    // ...but never leaks into persisted traces or results.
    expect(JSON.stringify(run.steps)).not.toContain("topsecret");
    expect(JSON.stringify(run.result)).not.toContain("topsecret");
  }, 30_000);

  it("keeps masking base secrets on reads while execution decrypts", async () => {
    await seedSecretFlow();
    const masked = await getVariables(
      platform.env,
      "secret-flow",
      true,
      TENANT_A,
    );
    expect(masked).toContainEqual({
      key: "api_key",
      secret: true,
      configured: true,
      overridden: false,
      value: "",
    });
    const executed = await getVariables(
      platform.env,
      "secret-flow",
      true,
      TENANT_A,
      true,
    );
    expect(executed).toContainEqual({
      key: "api_key",
      secret: true,
      configured: true,
      overridden: false,
      value: "topsecret",
    });
  }, 30_000);
});

describe("request destinations computed from hook variables", () => {
  const step: Step = {
    id: "session",
    name: "Start a quote session",
    method: "POST",
    url: "https://provider.test/sessions",
    headers: { "content-type": "application/json" },
    body: "{}",
    bodyType: "json",
    pre: "",
    post: "",
  };
  const quoteFlow: Flow = {
    id: "quote-session",
    name: "Test quote",
    description: "",
    kind: "quote",
    resultPrefix: "sample",
    steps: [],
    variables: [],
    input: {},
  };

  it("quotes using a URL value from the previous response and the current pre-request hook", async () => {
    const fetcher = vi
      .fn<(request: Request) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ reference: "session/7" }))
      .mockResolvedValueOnce(
        Response.json({ reference: "TEST-8", premium: 125000 }),
      );
    vi.stubGlobal("fetch", fetcher);
    const env: Env = {
      ...platform.env,
      HOOK_EXECUTOR: {
        async execute(code, { body, response }): Promise<HookResult> {
          const data = response ? JSON.parse(response) : {};
          if (code.includes('"session_reference"'))
            return { body, variables: { session_reference: data.reference } };
          if (code.includes('"currency"'))
            return { body, variables: { currency: "COP" } };
          return {
            body,
            variables: {
              sample_quote_number: data.reference,
              sample_premium_total: String(data.premium),
            },
          };
        },
      },
    };
    const flow = {
      ...quoteFlow,
      steps: [
        {
          ...step,
          post: 'bru.setVar("session_reference", JSON.parse(res.getBody()).reference);',
        },
        {
          ...step,
          id: "quote",
          name: "Get the quote",
          url: "https://provider.test/sessions/{{session_reference}}/quote?currency={{currency}}",
          pre: 'bru.setVar("currency", "COP");',
          post: 'const data = JSON.parse(res.getBody()); bru.setVar("sample_quote_number", data.reference); bru.setVar("sample_premium_total", data.premium);',
        },
      ],
    };
    const run = await execute(env, flow, {}, "live", null, TENANT_A);
    expect(run).toMatchObject({
      status: "success",
      result: {
        quoteNumber: "TEST-8",
        premiumTotal: "125000",
        currency: "COP",
      },
    });
    expect(fetcher.mock.calls.map(([request]) => request.url)).toEqual([
      "https://provider.test/sessions",
      "https://provider.test/sessions/session%2F7/quote?currency=COP",
    ]);
  });

  it("rejects a resolved sample destination before sending earlier live steps", async () => {
    const fetcher = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetcher);
    const flow = {
      ...quoteFlow,
      input: { endpoint: "https://example.invalid./orders" },
      steps: [
        { ...step, url: "https://provider.test/first" },
        { ...step, id: "sample", url: "{{endpoint}}" },
      ],
    };
    const run = await execute(
      platform.env,
      flow,
      flow.input,
      "live",
      null,
      TENANT_A,
    );
    expect(run).toMatchObject({
      status: "failed",
      error: "Cambia el destino de ejemplo o elige Simulado.",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not let a hook override the configured origin", async () => {
    const fetcher = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetcher);
    const env: Env = {
      ...platform.env,
      HOOK_EXECUTOR: {
        async execute(_code, { body }) {
          return { body, variables: { endpoint: "https://other.test/quotes" } };
        },
      },
    };
    const flow = {
      ...quoteFlow,
      input: { endpoint: "https://provider.test/quotes" },
      steps: [
        {
          ...step,
          url: "{{endpoint}}",
          pre: 'bru.setVar("endpoint", "https://other.test/quotes");',
        },
      ],
    };
    const run = await execute(env, flow, flow.input, "live", null, TENANT_A);
    expect(run).toMatchObject({
      status: "failed",
      error: "El hook no puede cambiar el origen del request.",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("flow step request cache", () => {
  it("caches opted-in live GETs and exposes cache metadata in the trace", async () => {
    const id = `cache-flow-${crypto.randomUUID()}`;
    const policy = {
      enabled: true,
      ttlSeconds: 60,
      scope: "tenant",
    } as const;
    await seedCacheFlow(id, { cache: policy });
    const fetcher = vi.fn(async () => Response.json({ cached: true }));
    vi.stubGlobal("fetch", fetcher);
    const flow = (await getFlow(platform.env, id, TENANT_A))!;

    const first = await execute(platform.env, flow, {}, "live", null, TENANT_A);
    const second = await execute(
      platform.env,
      flow,
      {},
      "live",
      null,
      TENANT_A,
    );

    expect(first.status).toBe("success");
    expect(second.status).toBe("success");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(first.steps[0]).toMatchObject({ cacheStatus: "miss" });
    expect(second.steps[0]).toMatchObject({ cacheStatus: "hit" });
    expect(second.steps[0]?.cacheAgeMs).toEqual(expect.any(Number));
  }, 30_000);

  it("invalidates a cached response when step configuration changes", async () => {
    const id = `cache-revision-${crypto.randomUUID()}`;
    const policy = { enabled: true, ttlSeconds: 60, scope: "tenant" } as const;
    await seedCacheFlow(id, { cache: policy, header: "one" });
    const fetcher = vi.fn(async () => Response.json({ cached: true }));
    vi.stubGlobal("fetch", fetcher);
    const firstFlow = (await getFlow(platform.env, id, TENANT_A))!;
    const changedFlow = {
      ...firstFlow,
      steps: firstFlow.steps.map((step) => ({
        ...step,
        headers: { "x-variant": "two" },
      })),
    };

    const first = await execute(
      platform.env,
      firstFlow,
      {},
      "live",
      null,
      TENANT_A,
    );
    const changed = await execute(
      platform.env,
      changedFlow,
      {},
      "live",
      null,
      TENANT_A,
    );

    expect(first.status).toBe("success");
    expect(changed.status).toBe("success");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(first.steps[0]).toMatchObject({ cacheStatus: "miss" });
    expect(changed.steps[0]).toMatchObject({ cacheStatus: "miss" });
  }, 30_000);

  it("does not cache writes even if a definition carries a cache policy", async () => {
    const id = `cache-post-${crypto.randomUUID()}`;
    await seedCacheFlow(id, {
      method: "POST",
      cache: { enabled: true, ttlSeconds: 60, scope: "tenant" },
    });
    const fetcher = vi.fn(async () => Response.json({ accepted: true }));
    vi.stubGlobal("fetch", fetcher);
    const flow = (await getFlow(platform.env, id, TENANT_A))!;

    const first = await execute(platform.env, flow, {}, "live", null, TENANT_A);
    const second = await execute(
      platform.env,
      flow,
      {},
      "live",
      null,
      TENANT_A,
    );

    expect(first.status).toBe("success");
    expect(second.status).toBe("success");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(first.steps[0]?.cacheStatus).toBeUndefined();
    expect(second.steps[0]?.cacheStatus).toBeUndefined();
  }, 30_000);

  it("never caches authentication flows, even when a GET step opts in", async () => {
    const id = `cache-auth-${crypto.randomUUID()}`;
    await seedCacheFlow(id, {
      kind: "auth",
      cache: { enabled: true, ttlSeconds: 60, scope: "tenant" },
    });
    const fetcher = vi.fn(async () => Response.json({ token: "fresh" }));
    vi.stubGlobal("fetch", fetcher);
    const flow = (await getFlow(platform.env, id, TENANT_A))!;

    const first = await execute(platform.env, flow, {}, "live", null, TENANT_A);
    const second = await execute(
      platform.env,
      flow,
      {},
      "live",
      null,
      TENANT_A,
    );

    expect(first.status).toBe("success");
    expect(second.status).toBe("success");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(first.steps[0]).toMatchObject({ cacheStatus: "bypass" });
    expect(second.steps[0]).toMatchObject({ cacheStatus: "bypass" });
  }, 30_000);

  it("keeps mock executions outside the cache and network", async () => {
    const id = `cache-mock-${crypto.randomUUID()}`;
    await seedCacheFlow(id, {
      cache: { enabled: true, ttlSeconds: 60, scope: "tenant" },
    });
    const fetcher = vi.fn(async () => Response.json({ unexpected: true }));
    vi.stubGlobal("fetch", fetcher);
    const flow = (await getFlow(platform.env, id, TENANT_A))!;

    const run = await execute(platform.env, flow, {}, "mock", null, TENANT_A);

    expect(run.status).toBe("success");
    expect(fetcher).not.toHaveBeenCalled();
    expect(run.steps[0]?.cacheStatus).toBeUndefined();
  }, 30_000);
});

describe("workspace execution options", () => {
  it("runs selected environment checks against a real local HTTP service and stops on failure", async () => {
    const { createServer } = await import("node:http");
    let calls = 0;
    const server = createServer((req, res) => {
      calls++;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          items: [{ ok: req.headers["x-api-key"] === "test-value" }],
          echo: req.headers["x-api-key"],
        }),
      );
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    try {
      await seedSecretFlow();
      await platform.env.DB.prepare(
        "INSERT INTO flow_variables(flow_id,key,value,secret) VALUES(?,?,?,?)",
      )
        .bind(
          "secret-flow",
          "env.test.api_key",
          await seal(platform.env, "test-value"),
          1,
        )
        .run();
      const flow = (await getFlow(platform.env, "secret-flow", TENANT_A))!;
      const addr = server.address();
      if (!addr || typeof addr === "string")
        throw new Error("No local address");
      const step = flow.steps[0]!;
      step.url = `http://127.0.0.1:${addr.port}/items`;
      step.checks = [
        { kind: "status", expected: "200", path: "" },
        { kind: "exists", path: "items.0", expected: "" },
        { kind: "equals", path: "items.0.ok", expected: "true" },
      ];
      const run = await execute(
        platform.env,
        flow,
        {},
        "live",
        null,
        TENANT_A,
        Date.now(),
        { environment: "test" },
      );
      expect(run.status).toBe("success");
      expect(run.environment).toBe("test");
      expect(JSON.stringify(run)).not.toContain("test-value");
      flow.steps.push({ ...step, id: "second" });
      const failed = await execute(
        platform.env,
        flow,
        {},
        "live",
        null,
        TENANT_A,
      );
      expect(failed.error).toContain("prueba 3");
      expect(failed.steps).toHaveLength(1);
      expect(calls).toBe(2);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }, 30000);
  it("exchanges OAuth client credentials only for live requests and redacts the access token", async () => {
    await seedSecretFlow();
    const flow = (await getFlow(platform.env, "secret-flow", TENANT_A))!;
    await platform.env.DB.prepare(
      "INSERT INTO flow_variables(flow_id,key,value,secret) VALUES(?,?,?,?)",
    )
      .bind("secret-flow", "client_id", "sample", 0)
      .run();
    const step = flow.steps[0]!;
    step.headers = {};
    step.oauth = {
      tokenUrl: "https://login.test/token",
      clientIdKey: "client_id",
      clientSecretKey: "api_key",
    };
    const fetcher = vi.fn(async (request: Request) => {
      if (request.url === step.oauth?.tokenUrl) {
        expect(
          new URLSearchParams(await request.text()).get("grant_type"),
        ).toBe("client_credentials");
        return Response.json({
          access_token: "short-lived-token",
          token_type: "Bearer",
        });
      }
      expect(request.headers.get("authorization")).toBe(
        "Bearer short-lived-token",
      );
      return Response.json({ echo: "short-lived-token" });
    });
    vi.stubGlobal("fetch", fetcher);
    await execute(platform.env, flow, {}, "mock", null, TENANT_A);
    expect(fetcher).not.toHaveBeenCalled();
    const run = await execute(platform.env, flow, {}, "live", null, TENANT_A);
    expect(run.status).toBe("success");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(run)).not.toContain("short-lived-token");
    step.oauth.tokenUrl = "http://login.test/token";
    expect(
      (await execute(platform.env, flow, {}, "live", null, TENANT_A)).status,
    ).toBe("failed");
    expect(fetcher).toHaveBeenCalledTimes(2);
  }, 30000);
  it("aborts a pending request and skips subsequent steps", async () => {
    await seedSecretFlow();
    const flow = (await getFlow(platform.env, "secret-flow", TENANT_A))!;
    flow.steps.push({ ...flow.steps[0]!, id: "second" });
    const controller = new AbortController();
    const fetcher = vi.fn(async (request: Request) => {
      controller.abort();
      request.signal.throwIfAborted();
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetcher);
    const run = await execute(
      platform.env,
      flow,
      {},
      "live",
      null,
      TENANT_A,
      Date.now(),
      { signal: controller.signal },
    );
    expect(run.status).toBe("cancelled");
    expect(run.steps[0]?.status).toBe("cancelled");
    expect(fetcher).toHaveBeenCalledOnce();
  }, 30000);
});

it("does not cache successful HTTP responses that fail a step assertion", async () => {
  const id = "checked-response";
  await seedCacheFlow(id, {
    cache: { enabled: true, ttlSeconds: 60, scope: "tenant" },
  });
  const flow = (await getFlow(platform.env, id, TENANT_A))!;
  flow.steps[0]!.checks = [{ kind: "equals", path: "ready", expected: "true" }];
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ready: false }))
    .mockResolvedValueOnce(Response.json({ ready: true }));
  vi.stubGlobal("fetch", fetcher);
  const run = () => execute(platform.env, flow, {}, "live", null, TENANT_A);
  expect((await run()).status).toBe("failed");
  expect((await run()).status).toBe("success");
  expect((await run()).steps[0]?.cacheStatus).toBe("hit");
  expect(fetcher).toHaveBeenCalledTimes(2);
}, 30000);

it("encrypts private drafts and isolates actors and tenants", async () => {
  const { privateRecord } = await import("./private-record");
  const record = (actor: string, tenant = TENANT_A) =>
    privateRecord(platform.env, tenant, actor, "draft:test", Date.now());
  const draft = { body: "private-value".repeat(12000) };
  await record("alice").write(draft);
  expect(await record("alice").read()).toEqual(draft);
  expect(await record("bob").read()).toBeNull();
  expect(await record("alice", "tenant:202").read()).toBeNull();
  expect(
    await platform.env.DB.prepare(
      "SELECT payload FROM savia_request_private WHERE actor_id='alice'",
    ).first("payload"),
  ).not.toContain("private-value");
  await record("alice").remove();
  expect(await record("alice").read()).toBeNull();
});

it("uses configured mock fields for downstream URL data without network access", async () => {
  await seedSecretFlow();
  const flow = (await getFlow(platform.env, "secret-flow", TENANT_A))!;
  const first = flow.steps[0]!;
  first.mock = {
    status: 200,
    contentType: "application/json",
    body: '{"data":{"id":123}}',
  };
  first.outputs = [{ key: "customer", path: "data.id" }];
  flow.steps.push({
    ...first,
    id: "second",
    outputs: [],
    url: "https://provider.test/{{customer}}",
    mock: { ...first.mock, body: '{"ok":true}' },
  });
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const run = await execute(platform.env, flow, {}, "mock", null, TENANT_A);
  expect(run.status).toBe("success");
  expect(run.steps[0].extracted).toContain("customer");
  expect(run.steps[0].startedAt).toEqual(expect.any(String));
  expect(run.steps[0].endedAt).toEqual(expect.any(String));
  expect(run.steps[0].producedVariables).toContain("customer");
  expect(run.steps[1].usedVariables).toContain("customer");
  expect(run.steps[1].dependencyStepIds).toContain("s1");
  expect(JSON.stringify(run.steps)).not.toMatch(/secret|token|private-value/i);
  expect(JSON.stringify(run.steps)).not.toContain("api_key");
  expect(run.steps[1].responseJson).toEqual({ ok: true });
  expect(fetcher).not.toHaveBeenCalled();
});

it("binds PKCE to the actor and state, consumes the code once and rotates expired tokens", async () => {
  const { pkce } = await import("./pkce");
  await seedSecretFlow();
  const step = (await getFlow(platform.env, "secret-flow", TENANT_A))!.steps[0];
  step.oauth = {
    authorizationUrl: "https://auth.test/start",
    redirectUri: "http://localhost/return",
    tokenUrl: "https://auth.test/token",
    clientIdKey: "client",
    clientSecretKey: "",
  };
  const client = (actor: string) =>
    pkce(platform.env, TENANT_A, actor, Date.now(), "secret-flow", step, [
      { key: "client", value: "public-client", secret: false },
    ]);
  const auth = await client("alice");
  const query = new URL(await auth.begin()).searchParams;
  expect(query.get("code_challenge_method")).toBe("S256");
  const callback =
    "http://localhost/return?code=one&state=" + query.get("state");
  const grants: string[] = [];
  vi.stubGlobal("fetch", async (request: Request) => {
    const body = new URLSearchParams(await request.text());
    grants.push(body.get("grant_type")!);
    if (grants.length === 1) {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(body.get("code_verifier")!),
      );
      expect(Buffer.from(digest).toString("base64url")).toBe(
        query.get("code_challenge"),
      );
      return Response.json({
        access_token: "first",
        refresh_token: "refresh",
        token_type: "Bearer",
        expires_in: 1,
      });
    }
    expect(body.get("refresh_token")).toBe("refresh");
    return Response.json({
      access_token: "second",
      token_type: "Bearer",
      expires_in: 3600,
    });
  });
  await expect((await client("bob")).finish(callback)).rejects.toThrow();
  await expect(auth.finish(callback + "wrong")).rejects.toThrow();
  await auth.finish(callback);
  await expect(auth.finish(callback)).rejects.toThrow();
  expect(await auth.token()).toBe("second");
  expect(await auth.token()).toBe("second");
  expect(grants).toEqual(["authorization_code", "refresh_token"]);
  await auth.disconnect();
  await expect(auth.token()).rejects.toThrow();
});

it("paginates runs deterministically for equal timestamps within one tenant", async () => {
  const { listRuns } = await import("./store");
  await platform.env.DB.batch(
    Array.from({ length: 22 }, (_, n) => {
      const id = "p" + String(n).padStart(2, "0");
      return platform.env.DB.prepare(
        "INSERT INTO tenant_flow_runs(id,tenant_id,flow_id,mode,status,created_at,summary) VALUES(?,?,?,'mock','success','same',?)",
      ).bind(
        id,
        n === 21 ? "tenant:202" : TENANT_A,
        "pages",
        JSON.stringify({ id }),
      );
    }),
  );
  const app = (await import("./index")).default;
  const page = (cursor = "") =>
    app.fetch(
      new Request(
        "https://savia-request.internal/api/connectors/history?mode=mock&cursor=" +
          encodeURIComponent(cursor),
        {
          headers: {
            "x-savia-actor": "alice",
            "x-savia-tenant": TENANT_A,
            "x-savia-connector-admin": "1",
            "x-savia-connector-roles": "[]",
          },
        },
      ),
      platform.env,
    );
  const first = (await (await page()).json()) as {
    items: { id: string }[];
    nextCursor: string;
  };
  expect(first.items).toHaveLength(20);
  expect(first.items[0].id).toBe("p20");
  expect(await (await page(first.nextCursor)).json()).toMatchObject({
    items: [{ id: "p00" }],
    nextCursor: null,
  });
  expect((await page("bad")).status).toBe(400);
  expect((await listRuns(platform.env, "pages", TENANT_A)).length).toBe(20);
  expect(await listRuns(platform.env, "pages", TENANT_A, 20)).toEqual([
    { id: "p00" },
  ]);
});

it("keeps private API drafts separate from OAuth records and requires an actor", async () => {
  const app = (await import("./index")).default;
  const request = (path: string, actor: string, method = "GET") =>
    app.fetch(
      new Request("https://savia-request.internal/api/workspace/" + path, {
        method,
        headers: {
          "x-savia-actor": actor,
          "x-savia-tenant": TENANT_A,
          "content-type": "application/json",
        },
        body:
          method === "PUT" ? JSON.stringify({ name: "private" }) : undefined,
      }),
      platform.env,
    );
  expect((await request("preferences", "")).status).toBe(403);
  expect((await request("buttons%3Aclaims", "alice", "PUT")).status).toBe(200);
  expect(await (await request("buttons%3Aclaims", "bob")).json()).toEqual({
    value: null,
  });
  expect((await request("mapping%3Aexample", "alice", "PUT")).status).toBe(200);
  expect(await (await request("mapping%3Aexample", "bob")).json()).toEqual({
    value: null,
  });
  expect((await request("tokens%3Aanything", "alice")).status).toBe(400);
  expect((await request("draft%3Aexample", "alice", "PUT")).status).toBe(200);
  expect(await (await request("draft%3Aexample", "alice")).json()).toEqual({
    value: { name: "private" },
  });
  expect(await (await request("draft%3Aexample", "bob")).json()).toEqual({
    value: null,
  });
});

it("publishes pinned connector actions and enforces roles, revisions, employee grants and withdrawal", async () => {
  const app = (await import("./index")).default;
  const { publishFlow } = await import("./store");
  await seedSecretFlow();
  const version = await publishFlow(platform.env, "secret-flow", TENANT_A);
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const call = (
    path: string,
    role: string,
    body?: unknown,
    employee?: string,
    tenant = TENANT_A,
    method = body ? "POST" : "GET",
    workflow = false,
  ) =>
    app.fetch(
      new Request("https://savia-request.internal/api/connectors" + path, {
        method,
        headers: {
          "content-type": "application/json",
          "x-savia-tenant": tenant,
          "x-savia-actor": "bob",
          "x-savia-connector-roles": JSON.stringify([role]),
          ...(workflow ? { "x-savia-workflow-execution": "job" } : {}),
          ...(role === "admin" ? { "x-savia-connector-admin": "1" } : {}),
          ...(employee ? { "x-savia-employee": employee } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
      platform.env,
    );
  const draft = {
    name: "Shared",
    flowIds: ["secret-flow"],
    readRoles: ["viewer"],
    runRoles: ["operator"],
    employees: ["authorized"],
    allowLive: false,
  };
  const publish = (role: string, changes = {}) =>
    call("/crm", role, { ...draft, ...changes }, undefined, TENANT_A, "PUT");
  const requestCatalog = async (role: string, tenant = TENANT_A) =>
    (
      await call("/catalog", role, undefined, undefined, tenant)
    ).json() as Promise<{ actions: { flowId: string; versionId: string }[] }>;
  expect((await requestCatalog("admin")).actions).toContainEqual(
    expect.objectContaining({ flowId: "secret-flow", versionId: version!.id }),
  );
  expect((await requestCatalog("operator")).actions).toEqual([]);
  expect((await publish("viewer")).status).toBe(403);
  const response = await publish("admin");
  expect(response.status).toBe(200);
  const { revision } = (await response.json()) as { revision: string };
  expect((await publish("admin")).status).toBe(409);
  expect(await (await call("", "denied")).json()).toEqual([]);
  expect(
    await (await call("", "admin", undefined, undefined, "tenant:202")).json(),
  ).toEqual([]);
  const button = {
    connectorId: "crm",
    connectorRevision: revision,
    actionId: "secret-flow",
    actionVersionId: version!.id,
    name: "Contact",
    mode: "mock",
    roles: ["operator"],
    members: [],
    apps: ["studio"],
    collection: "contacts",
    inputMappings: [],
    outputMappings: [],
  };
  const share = (role: string, changes = {}) =>
    call(
      "/crm/buttons",
      role,
      { ...button, ...changes },
      undefined,
      TENANT_A,
      "PUT",
    );
  expect((await share("operator")).status).toBe(403);
  expect((await share("admin", { actionVersionId: "old" })).status).toBe(400);
  expect((await share("admin")).status).toBe(200);
  expect((await requestCatalog("operator")).actions).toEqual([
    expect.objectContaining({
      flowId: "secret-flow",
      versionId: version!.id,
      live: [],
    }),
  ]);
  expect((await requestCatalog("viewer")).actions).toEqual([]);
  expect((await requestCatalog("operator", "tenant:202")).actions).toEqual([]);
  expect((await call("/dependencies/secret-flow", "viewer")).status).toBe(403);
  expect(
    await (await call("/dependencies/secret-flow", "admin")).json(),
  ).toMatchObject({
    connectors: [
      {
        employees: ["authorized"],
        buttons: [{ collection: "contacts", name: "Contact" }],
      },
    ],
  });
  const catalog = async (role: string, app = "studio") =>
    (await call("?collection=contacts&app=" + app, role)).json() as Promise<
      { sharedButtons?: unknown[] }[]
    >;
  expect((await catalog("operator"))[0].sharedButtons).toMatchObject([
    { name: "Contact" },
  ]);
  expect((await catalog("operator", "other"))[0].sharedButtons).toBeUndefined();
  expect((await catalog("viewer"))[0].sharedButtons).toBeUndefined();
  expect((await share("admin", { roles: [], members: ["alice"] })).status).toBe(
    200,
  );
  expect((await catalog("operator"))[0].sharedButtons).toBeUndefined();
  expect((await share("admin", { roles: [], members: ["bob"] })).status).toBe(
    200,
  );
  expect((await catalog("operator"))[0].sharedButtons).toHaveLength(1);
  expect((await share("admin", { remove: true })).status).toBe(200);
  expect((await catalog("operator"))[0].sharedButtons).toBeUndefined();
  const items = await (await call("", "viewer")).json();
  expect(items).toMatchObject([
    { permission: "read", actions: [{ versionId: version!.id }] },
  ]);
  expect(JSON.stringify(items)).not.toContain("authorized");
  const spec = await (await call("/crm/openapi.json", "viewer")).text();
  expect(spec).toContain("/crm/actions/secret-flow");
  expect(spec).not.toContain("api_key");
  const input = { mode: "mock", revision, input: {} };
  const path = "/crm/actions/secret-flow";
  expect((await call(path, "viewer", input)).status).toBe(403);
  expect((await call(path, "operator", input, "unknown")).status).toBe(403);
  expect(
    (await call(path, "operator", { ...input, mode: "live" })).status,
  ).toBe(403);
  expect(
    (await call(path, "operator", { ...input, input: { undeclared: "x" } }))
      .status,
  ).toBe(400);
  await platform.env.DB.prepare(
    "UPDATE flows SET definition=json_set(definition,'$.input',json(?)) WHERE id='secret-flow'",
  )
    .bind(JSON.stringify({ city: "private-default" }))
    .run();
  const latest = await publishFlow(platform.env, "secret-flow", TENANT_A);
  expect((await call("/crm/changes", "viewer")).status).toBe(403);
  const changes = await (await call("/crm/changes", "admin")).json();
  expect(changes).toMatchObject({
    revision,
    actions: [
      {
        versionId: version!.id,
        latest: latest!.id,
        added: ["city"],
        removed: [],
      },
    ],
  });
  expect(JSON.stringify(changes)).not.toContain("private-default");
  const result = await (
    await call(path, "operator", input, "authorized")
  ).json();
  expect(result).toMatchObject({ versionId: version!.id, status: "success" });
  expect(JSON.stringify(result)).not.toContain("topsecret");
  expect((await call("/metrics", "viewer")).status).toBe(403);
  expect((await call("/metrics?hours=13", "admin")).status).toBe(400);
  expect(await (await call("/metrics", "admin")).json()).toMatchObject({
    groups: [
      {
        flow: "secret-flow",
        status: "success",
        mode: "mock",
        total: 1,
        timed: 1,
        averageMs: expect.any(Number),
        peakMs: expect.any(Number),
      },
    ],
  });
  expect(
    await (
      await call("/metrics", "admin", undefined, undefined, "tenant:202")
    ).json(),
  ).toMatchObject({ groups: [] });
  expect(fetcher).not.toHaveBeenCalled();
  expect(
    (await publish("admin", { revision, allowAutomation: true })).status,
  ).toBe(400);
  const live = (await (
    await publish("admin", { revision, allowLive: true })
  ).json()) as { revision: string; actions: { versionId: string }[] };
  const job = (rev: string, versionId: string) =>
    call(
      path,
      "operator",
      { mode: "live", input: {}, revision: rev, versionId },
      undefined,
      TENANT_A,
      "POST",
      true,
    );
  expect((await job(live.revision, live.actions[0].versionId)).status).toBe(
    403,
  );
  const auto = (await (
    await publish("admin", {
      revision: live.revision,
      allowLive: true,
      allowAutomation: true,
      retryPolicy: "reads",
    })
  ).json()) as typeof live;
  expect((await requestCatalog("operator")).actions).toMatchObject([
    { live: [{ id: "crm", revision: auto.revision }] },
  ]);
  expect((await job(auto.revision, "wrong")).status).toBe(403);
  expect(fetcher).not.toHaveBeenCalled();
  fetcher
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValue(Response.json({ ok: true }));
  expect((await job(auto.revision, auto.actions[0].versionId)).status).toBe(
    200,
  );
  expect(fetcher).toHaveBeenCalledTimes(2);
  const updated = (await (
    await publish("admin", { revision: auto.revision })
  ).json()) as {
    revision: string;
  };
  expect((await call(path, "operator", input)).status).toBe(409);
  expect(
    (
      await call(
        "/crm?revision=" + updated.revision,
        "admin",
        {},
        undefined,
        TENANT_A,
        "DELETE",
      )
    ).status,
  ).toBe(200);
  expect(await (await call("", "admin")).json()).toEqual([]);
});

it("keeps published POST requests pinned across draft edits and never retries ordinary writes", async () => {
  const app = (await import("./index")).default;
  const { createServer } = await import("node:http");
  const calls: { path: string; body: string; method: string | undefined }[] =
    [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push({ path: req.url ?? "", body, method: req.method });
    res.writeHead(req.url === "/draft" ? 503 : 200, {
      "Content-Type": "application/json",
    });
    res.end(JSON.stringify({ accepted: req.url === "/published" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing loopback port");
    const call = (
      method: string,
      path: string,
      body?: unknown,
      tenant = TENANT_A,
    ) =>
      app.fetch(
        new Request("https://savia-request.internal" + path, {
          method,
          headers: {
            "x-savia-tenant": tenant,
            "x-savia-actor": "demo",
            "content-type": "application/json",
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
        platform.env,
      );
    const path = "/api/flows/order-status";
    const save = (route: string) =>
      call("PUT", path, {
        name: "Order status",
        input: { code: "" },
        steps: [
          {
            id: "status",
            name: "Status",
            method: "POST",
            headers: { "content-type": "application/json" },
            bodyType: "json",
            body: '{"code":"{{code}}"}',
            url: "http://127.0.0.1:" + address.port + route,
            pre: "",
            post: "",
          },
        ],
      });
    expect((await save("/published")).status).toBe(200);
    const version = (await (
      await call("POST", path + "/publish", {})
    ).json()) as { id: string };
    expect(version.id).toBeTruthy();
    expect((await save("/draft")).status).toBe(200);
    const input = { mode: "live", input: { code: "PED-205" } };
    const draft = await (await call("POST", path + "/runs", input)).json();
    expect(draft).toMatchObject({
      status: "failed",
      versionId: null,
      steps: [{ httpStatus: 503 }],
    });
    const run = (await (
      await call("POST", "/v1/flows/order-status/runs", {
        ...input,
        versionId: version.id,
      })
    ).json()) as { id: string };
    expect(run).toMatchObject({
      status: "success",
      versionId: version.id,
      result: { response: { accepted: true } },
    });
    expect(calls.map((c) => c.path)).toEqual(["/draft", "/published"]);
    for (const entry of calls) {
      expect(entry.method).toBe("POST");
      expect(JSON.parse(entry.body)).toEqual(input.input);
    }
    const detail = path + "/runs/" + run.id;
    expect(await (await call("GET", detail)).json()).toMatchObject({
      run,
      flow: { steps: [{ url: expect.stringMatching(/\/published$/) }] },
    });
    expect((await call("GET", detail, undefined, "tenant:202")).status).toBe(
      404,
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 30000);

it("lists the latest status only from the active tenant without request content", async () => {
  const app = (await import("./index")).default;
  await seedSecretFlow();
  for (const [id, scope, status, day] of [
    ["old", TENANT_A, "failed", "01"],
    ["new", TENANT_A, "success", "02"],
    ["other", "tenant:202", "failed", "03"],
  ] as const) {
    await platform.env.DB.prepare(
      "INSERT INTO tenant_flow_runs(id,tenant_id,flow_id,mode,status,created_at,summary) VALUES(?,?,?,?,?,?,?)",
    )
      .bind(
        id,
        scope,
        "secret-flow",
        "mock",
        status,
        "2026-01-" + day,
        JSON.stringify({ result: "private-response" }),
      )
      .run();
  }
  const res = await app.fetch(
    new Request("https://savia-request.internal/api/flows", {
      headers: { "x-savia-tenant": TENANT_A, "x-savia-actor": "demo" },
    }),
    platform.env,
  );
  const list = (await res.json()) as { id: string; lastRun?: unknown }[];
  expect(list.find((row) => row.id === "secret-flow")?.lastRun).toEqual({
    status: "success",
    mode: "mock",
    createdAt: "2026-01-02",
  });
  expect(JSON.stringify(list)).not.toContain("private-response");
});

it("stops the simulation at a requested boundary without persisting or returning payloads", async () => {
  const app = (await import("./index")).default;
  const provider = vi.fn();
  vi.stubGlobal("fetch", provider);
  const step = {
    id: "first",
    name: "lookup",
    method: "GET",
    url: "https://example.test/orders",
    headers: {},
    body: "",
    pre: "",
    post: "",
    outputs: [{ key: "orderId", path: "id" }],
    mock: {
      status: 200,
      body: '{"id":"private-123"}',
      contentType: "application/json",
    },
  };
  await platform.env.DB.prepare("INSERT INTO flows(id,definition) VALUES(?,?)")
    .bind(
      "debug",
      JSON.stringify({
        id: "debug",
        name: "Debug",
        description: "",
        input: {},
        variables: [],
        steps: [
          step,
          {
            ...step,
            id: "second",
            url: step.url + "/{{orderId}}",
            outputs: [],
            mock: { ...step.mock, status: 409 },
          },
        ],
      }),
    )
    .run();
  const call = (
    debugThrough: number,
    mode = "mock",
    extras: Record<string, unknown> = {},
  ) =>
    app.fetch(
      new Request("https://savia-request.internal/api/flows/debug/runs", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-savia-tenant": TENANT_A,
          "x-savia-actor": "demo",
        },
        body: JSON.stringify({ debugThrough, mode, input: {}, ...extras }),
      }),
      platform.env,
    );
  for (const limit of [0, 1.5, 3]) expect((await call(limit)).status).toBe(400);
  expect((await call(1, "live")).status).toBe(400);
  const scenario = {
    stepId: "second",
    status: 429,
    delayMs: 5,
    json: '{"code":"synthetic-private"}',
  };
  const lab = { environment: "test", scenario };
  for (const invalid of [
    { ...lab, environment: "production" },
    { ...lab, inspectMock: true },
    ...[
      { delayMs: 3001 },
      { status: 302 },
      { stepId: "first" },
      { json: "{" },
      { json: "0".repeat(16385) },
    ].map((patch) => ({ ...lab, scenario: { ...scenario, ...patch } })),
  ]) {
    expect((await call(2, "mock", invalid)).status).toBe(400);
  }
  expect((await call(2, "live", lab)).status).toBe(400);
  for (const status of [200, 401, 403, 404, 429, 500, "timeout"]) {
    const result = (await (
      await call(2, "mock", { ...lab, scenario: { ...scenario, status } })
    ).json()) as { status: string; steps: { httpStatus?: number }[] };
    expect(result.status).toBe(status === 200 ? "success" : "failed");
    expect(result.steps[1].httpStatus).toBe(
      status === "timeout" ? undefined : status,
    );
    expect(JSON.stringify(result)).not.toMatch(
      /synthetic-private|private-123|responseJson/,
    );
  }
  const first = await (await call(1)).json();
  expect(first).toMatchObject({
    status: "success",
    steps: [
      {
        stepId: "first",
        producedVariables: ["orderId"],
        inspectedVariables: ["orderId"],
      },
    ],
  });
  const second = await (await call(2)).json();
  expect(second).toMatchObject({
    status: "failed",
    steps: [
      { stepId: "first" },
      { stepId: "second", httpStatus: 409, usedVariables: ["orderId"] },
    ],
  });
  expect(JSON.stringify([first, second])).not.toMatch(
    /private-123|example.test|responseJson/,
  );
  expect(
    await platform.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM tenant_flow_runs",
    ).first("n"),
  ).toBe(0);
  expect(provider).not.toHaveBeenCalled();
});
it("compares consecutive latency windows and isolates expiry alerts from other organizations", async () => {
  const app = (await import("./index")).default;
  const now = Date.now();
  for (let i = 0; i < 10; i++) {
    await platform.env.DB.prepare(
      "INSERT INTO tenant_flow_runs(id,tenant_id,flow_id,mode,status,created_at,summary) VALUES(?,?,?,?,?,?,?)",
    )
      .bind(
        "r" + i,
        TENANT_A,
        "orders",
        "mock",
        "success",
        new Date(now - 1000 * i).toISOString(),
        JSON.stringify({ durationMs: i < 5 ? 900 : 200 }),
      )
      .run();
  }
  for (const [org, name, days] of [
    [TENANT_A, "Soon", 3],
    [TENANT_A, "Later", 14],
    ["tenant:202", "Hidden", 1],
  ] as const) {
    await platform.env.DB.prepare(
      "INSERT INTO savia_request_connections(tenant_id,id,name,allowed_hosts,credentials,updated_at,expires_at) VALUES(?,?,?,?,?,?,?)",
    )
      .bind(
        org,
        "test::" + name,
        name,
        "[]",
        "PRIVATE",
        new Date(now).toISOString(),
        new Date(now + days * 86400000).toISOString(),
      )
      .run();
  }
  const response = await app.fetch(
    new Request("https://savia-request.internal/api/connectors/metrics", {
      headers: {
        "x-savia-tenant": TENANT_A,
        "x-savia-actor": "admin",
        "x-savia-connector-admin": "1",
        "x-savia-connector-roles": "[]",
      },
    }),
    platform.env,
  );
  const report = await response.json();
  expect(report).toMatchObject({
    groups: [{ degraded: true, averageMs: 550, total: 10 }],
    expiring: [{ name: "Soon", environment: "test" }],
  });
  expect(JSON.stringify(report)).not.toMatch(/PRIVATE|Hidden|Later/);
});
it("previews only a scoped pinned version and exposes allowlisted fixture values only by opt-in", async () => {
  const app = (await import("./index")).default;
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  const values = {
    status: "ready",
    count: 3,
    ok: false,
    customer: "private-name",
    state: "private-state",
    email: "private@mail.test",
    secret: "private",
    nested: { status: "ok" },
  };
  const flow = {
    id: "allow",
    name: "Fixture",
    description: "",
    input: {},
    variables: [],
    steps: [
      {
        id: "probe",
        name: "Probe",
        method: "GET",
        url: "https://example.test",
        body: "",
        pre: "",
        post: "",
        headers: {},
        mock: {
          status: 200,
          body: JSON.stringify(values),
          contentType: "application/json",
        },
        outputs: ["status", "count", "ok", "customer", "state", "email"].map(
          (key) => ({ key, path: key }),
        ),
      },
    ],
  };
  const db = platform.env.DB;
  await db
    .prepare(
      "INSERT INTO tenant_flow_versions (tenant_id,flow_id,id,definition,created_at) VALUES (?,?,?,?,?)",
    )
    .bind(
      TENANT_A,
      flow.id,
      "pinned",
      JSON.stringify(flow),
      new Date().toISOString(),
    )
    .run();
  await db
    .prepare(
      "INSERT INTO tenant_flows (tenant_id,flow_id,definition,updated_at) VALUES (?,?,?,?)",
    )
    .bind(TENANT_A, flow.id, JSON.stringify(flow), new Date().toISOString())
    .run();
  const call = (path: string, tenant: string, body: unknown) =>
    app.fetch(
      new Request("https://savia-request.internal/api/flows/allow/" + path, {
        method: "POST",
        headers: {
          "x-savia-tenant": tenant,
          "x-savia-actor": "tester",
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      }),
      platform.env,
    );
  const args = { mode: "mock", input: {}, debugThrough: 1 };
  const normal = await (await call("runs", TENANT_A, args)).json();
  expect(JSON.stringify(normal)).not.toMatch(/publicMockValues|private|ready/);
  const debug = (await (
    await call("runs", TENANT_A, { ...args, inspectMock: true })
  ).json()) as { steps: { publicMockValues: unknown }[] };
  expect(debug.steps[0].publicMockValues).toEqual({
    status: "ready",
    count: 3,
    ok: false,
  });
  expect(JSON.stringify(debug)).not.toContain("private");
  const preview = "versions/pinned/preview";
  expect((await call(preview, "tenant:999999", {})).status).toBe(404);
  expect(
    await (await call(preview, TENANT_A, { mode: "live" })).json(),
  ).toEqual({ success: true, steps: 1 });
  expect(
    await db.prepare("SELECT COUNT(*) AS n FROM tenant_flow_runs").first("n"),
  ).toBe(0);
  expect(network).not.toHaveBeenCalled();
});

it("allows only one private reconciliation writer per revision and isolates other principals", async () => {
  const app = (await import("./index")).default;
  const call = (actor: string, tenant: string, value?: unknown) =>
    app.fetch(
      new Request(
        "https://savia-request.internal/api/workspace/reconcile%3Aorders.code",
        {
          method: value === undefined ? "GET" : "PUT",
          headers: {
            "x-savia-tenant": tenant,
            "x-savia-actor": actor,
            "content-type": "application/json",
          },
          body: JSON.stringify(value),
        },
      ),
      platform.env,
    );
  for (const revision of [0, 1]) {
    const responses = await Promise.all(
      ["a", "b"].map((code) =>
        call("one", TENANT_A, { rows: [{ code }], revision }),
      ),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  }
  expect(await (await call("one", TENANT_A)).json()).toMatchObject({
    value: { revision: 2 },
  });
  expect(await (await call("two", TENANT_A)).json()).toEqual({ value: null });
  expect(await (await call("one", "tenant:888")).json()).toEqual({
    value: null,
  });
  expect((await call("one", TENANT_A, null)).status).toBe(400);
});
