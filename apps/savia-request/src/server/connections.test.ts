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
import app from "./index";
import { connectionHeaders } from "./connections";
import { execute } from "./runner";
import { unseal } from "./store";
import type { Env } from "./env";
import type { Flow } from "./types";

let platform: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;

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
    Buffer.alloc(32, 9).toString("base64");
});

beforeEach(async () => {
  await platform.env.DB.exec(
    "DELETE FROM savia_request_connections; DELETE FROM savia_request_audit;",
  );
  vi.unstubAllGlobals();
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await platform?.dispose();
});

function call(
  method: string,
  path: string,
  body?: unknown,
  tenant = "tenant:101",
  options: { admin?: boolean; employee?: string } = {},
) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-savia-tenant": tenant,
    "x-savia-actor": "admin-1",
    "x-savia-connector-admin": options.admin === false ? "0" : "1",
  };
  if (options.employee) headers["x-savia-employee"] = options.employee;
  return app.fetch(
    new Request("https://savia-request.internal" + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    platform.env,
  );
}

describe("shared request connections", () => {
  it("stores secrets encrypted, returns safe metadata, and isolates tenant records", async () => {
    const saved = await call("PUT", "/api/connections/acme", {
      name: "Acme API",
      allowedHosts: ["api.acme.example"],
      headers: { "x-api-key": "top-secret" },
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      id: "acme",
      name: "Acme API",
      allowedHosts: ["api.acme.example"],
      headerNames: ["x-api-key"],
    });
    const row = await platform.env.DB.prepare(
      "SELECT credentials FROM savia_request_connections WHERE tenant_id=? AND id=?",
    )
      .bind("tenant:101", "acme")
      .first<{ credentials: string }>();
    expect(row?.credentials).not.toContain("top-secret");
    expect(JSON.parse(await unseal(platform.env, row!.credentials))).toEqual({
      "x-api-key": "top-secret",
    });
    const otherTenant = await call(
      "GET",
      "/api/connections",
      undefined,
      "tenant:202",
    );
    expect(await otherTenant.json()).toEqual([]);
  });

  it("isolates connection secrets by environment and locally checks without sending a request", async () => {
    await call("PUT", "/api/connections/acme", {
      name: "Acme test",
      environment: "test",
      allowedHosts: ["api.acme.example"],
      headers: { "x-api-key": "test-secret" },
    });
    expect(
      await (await call("GET", "/api/connections?environment=base")).json(),
    ).toEqual([]);
    expect(
      await (await call("GET", "/api/connections?environment=test")).json(),
    ).toMatchObject([
      { id: "acme", environment: "test", headerNames: ["x-api-key"] },
    ]);
    await expect(
      connectionHeaders(
        platform.env,
        "tenant:101",
        "acme",
        new URL("https://api.acme.example/"),
        "base",
      ),
    ).rejects.toThrow("ya no está disponible");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const checked = await call("POST", "/api/connections/acme/check", {
      environment: "test",
      url: "https://api.acme.example/health",
    });
    expect(checked.status).toBe(200);
    expect(await checked.json()).toMatchObject({
      ok: true,
      host: "api.acme.example",
      headerNames: ["x-api-key"],
      sentRequest: false,
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(
      (
        await call("POST", "/api/connections/acme/check", {
          environment: "production",
          url: "https://api.acme.example/health",
        })
      ).status,
    ).toBe(400);
  });

  it("requires tenant admin and rejects unsafe host/header configuration", async () => {
    expect(
      (
        await call("GET", "/api/connections", undefined, "tenant:101", {
          admin: false,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("GET", "/api/connections", undefined, "tenant:101", {
          employee: "employee:1",
        })
      ).status,
    ).toBe(403);
    for (const host of [
      "*.acme.example",
      "http://api.acme.example",
      "127.0.0.1",
      "localhost",
    ]) {
      const response = await call("PUT", "/api/connections/unsafe", {
        name: "Unsafe",
        allowedHosts: [host],
        headers: { "x-api-key": "secret" },
      });
      expect(response.status).toBe(400);
    }
  });

  it("preserves existing secret values on empty replacements and checks exact hosts", async () => {
    await call("PUT", "/api/connections/acme", {
      name: "Acme API",
      allowedHosts: ["api.acme.example"],
      headers: { "x-api-key": "top-secret" },
    });
    const saved = await call("PUT", "/api/connections/acme", {
      name: "Acme API v2",
      allowedHosts: ["api.acme.example"],
      headers: { "x-api-key": "" },
    });
    expect(saved.status).toBe(200);
    await expect(
      connectionHeaders(
        platform.env,
        "tenant:101",
        "acme",
        new URL("https://api.acme.example/v1"),
      ),
    ).resolves.toEqual({ "x-api-key": "top-secret" });
    await expect(
      connectionHeaders(
        platform.env,
        "tenant:101",
        "acme",
        new URL("https://other.acme.example/v1"),
      ),
    ).rejects.toThrow("no está autorizada");
    await expect(
      connectionHeaders(
        platform.env,
        "tenant:202",
        "acme",
        new URL("https://api.acme.example/v1"),
      ),
    ).rejects.toThrow("ya no está disponible");
  });

  it("rotates credentials, enforces expiry before fetch, and keeps diagnostics secret-free", async () => {
    const expiry = new Date(Date.now() + 3_600_000).toISOString();
    await call("PUT", "/api/connections/auth", {
      name: "Auth API",
      allowedHosts: ["api.auth.example"],
      headers: { authorization: "Bearer old-private" },
      expiresAt: expiry,
    });
    const rotated = await call("PUT", "/api/connections/auth", {
      name: "Auth API",
      allowedHosts: ["api.auth.example"],
      headers: { authorization: "Bearer rotated-private" },
    });
    expect(await rotated.json()).toMatchObject({
      headerNames: ["authorization"],
      expiresAt: expiry,
    });

    const diagnostic = await call("POST", "/api/connections/auth/check", {
      url: "https://api.auth.example/profile",
    });
    const diagnosticText = await diagnostic.text();
    expect(JSON.parse(diagnosticText)).toMatchObject({
      ok: true,
      headerNames: ["authorization"],
      expiresAt: expiry,
      sentRequest: false,
    });
    expect(diagnosticText).not.toContain("rotated-private");

    const fetcher = vi.fn(async (request: Request) => {
      expect(request.headers.get("authorization")).toBe(
        "Bearer rotated-private",
      );
      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetcher);
    const flow: Flow = {
      id: "rotated-auth-flow",
      name: "Rotated auth",
      description: "",
      input: {},
      variables: [],
      steps: [
        {
          id: "profile",
          name: "profile",
          url: "https://api.auth.example/profile",
          method: "GET",
          headers: {},
          body: "",
          pre: "",
          post: "",
          connectionId: "auth",
        },
      ],
    };
    const success = await execute(
      platform.env,
      flow,
      {},
      "live",
      null,
      "tenant:101",
    );
    expect(success.status).toBe("success");
    expect(JSON.stringify(success)).not.toContain("rotated-private");
    expect(fetcher).toHaveBeenCalledOnce();

    await call("PUT", "/api/connections/auth", {
      name: "Auth API",
      allowedHosts: ["api.auth.example"],
      headers: {},
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const expired = await execute(
      platform.env,
      flow,
      {},
      "live",
      null,
      "tenant:101",
    );
    expect(expired.status).toBe("failed");
    expect(fetcher).toHaveBeenCalledOnce();
    expect(JSON.stringify(expired)).not.toContain("rotated-private");
    expect(JSON.stringify(expired)).toContain("expiró");
  });

  it("reports simulated provider authorization errors without leaking credentials", async () => {
    await call("PUT", "/api/connections/auth", {
      name: "Auth API",
      allowedHosts: ["api.auth.example"],
      headers: { authorization: "Bearer private-error-token" },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (request: Request) => {
        expect(request.headers.get("authorization")).toBe(
          "Bearer private-error-token",
        );
        return Response.json(
          { error: "invalid_token", received: "Bearer private-error-token" },
          { status: 401 },
        );
      }),
    );
    const flow: Flow = {
      id: "auth-error-flow",
      name: "Auth error",
      description: "",
      input: {},
      variables: [],
      steps: [
        {
          id: "profile",
          name: "profile",
          url: "https://api.auth.example/profile",
          method: "GET",
          headers: {},
          body: "",
          pre: "",
          post: "",
          connectionId: "auth",
        },
      ],
    };
    const run = await execute(
      platform.env,
      flow,
      {},
      "live",
      null,
      "tenant:101",
    );
    expect(run.status).toBe("failed");
    expect(JSON.stringify(run)).not.toContain("private-error-token");
    expect(JSON.stringify(run)).toContain("HTTP 401");
  });

  it("injects the selected connection only for its authorized live HTTPS host", async () => {
    await call("PUT", "/api/connections/acme", {
      name: "Acme API",
      allowedHosts: ["api.acme.example"],
      headers: { "x-api-key": "connection-secret" },
    });
    const flow: Flow = {
      id: "shared-request",
      name: "Shared request",
      description: "",
      input: {},
      variables: [],
      steps: [
        {
          id: "read",
          name: "read",
          url: "https://api.acme.example/v1",
          method: "GET",
          headers: {},
          body: "",
          pre: "",
          post: "",
          connectionId: "acme",
        },
      ],
    };
    const fetcher = vi.fn(async (request: Request) => {
      expect(request.headers.get("x-api-key")).toBe("connection-secret");
      return Response.json({ echo: "connection-secret" });
    });
    const hookResponses: string[] = [];
    platform.env.HOOK_EXECUTOR = {
      execute: async (_code, payload) => {
        hookResponses.push(payload.response ?? "");
        return { body: payload.body, variables: {} };
      },
    };
    flow.steps[0]!.post = "post";
    vi.stubGlobal("fetch", fetcher);
    const run = await execute(
      platform.env,
      flow,
      {},
      "live",
      null,
      "tenant:101",
    );
    expect(run.status).toBe("success");
    expect(JSON.stringify(run)).not.toContain("connection-secret");
    expect(hookResponses).toEqual(['{"echo":"[oculto]"}']);
    expect(fetcher).toHaveBeenCalledOnce();

    flow.steps[0]!.url = "https://other.acme.example/v1";
    const rejected = await execute(
      platform.env,
      flow,
      {},
      "live",
      null,
      "tenant:101",
    );
    expect(rejected.status).toBe("failed");
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
