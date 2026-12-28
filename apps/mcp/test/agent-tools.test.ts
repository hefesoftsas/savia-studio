import { Client } from "@prefecthq/fastmcp-ts/client";
import { describe, expect, it, vi } from "vitest";
import { SaviaApiClient } from "../src/savia-api";
import { createSaviaMcpServer } from "../src/server";
import worker from "../src/worker";

const operation = {
  name: "savia_plugin_read",
  description: "Read plugin data",
  group: "plugins",
  plugin: "example",
  write: false,
  inputSchema: { type: "object", properties: {} },
};

describe("agent operations", () => {
  it("finds operations in the active workspace and sends only supported filters", async () => {
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        expect(new Headers(init?.headers).get("authorization")).toBe(
          "Bearer user",
        );
        if (url.pathname === "/v1/assistant/active-tenant")
          return Response.json({ activeTenantId: 14 });
        expect(url.pathname).toBe("/v1/tenants/14/agent-tools");
        expect(Object.fromEntries(url.searchParams)).toEqual({
          q: "claim & policy",
          plugin: "example",
          effect: "read",
          name: "savia_plugin_read",
          offset: "0",
          limit: "25",
        });
        return Response.json({
          data: {
            tenantId: 14,
            total: 1,
            nextOffset: null,
            operations: [operation],
          },
        });
      },
    );
    const api = new SaviaApiClient("https://api.test", "user", fetcher);
    await expect(
      api.findAgentOperations({
        q: "claim & policy",
        plugin: "example",
        effect: "read",
        name: "savia_plugin_read",
        offset: 0,
        limit: 25,
      }),
    ).resolves.toMatchObject({ tenantId: 14, operations: [operation] });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("fails closed without a workspace and rejects stale workspace IDs before execution", async () => {
    let activeTenantId: number | undefined;
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      expect(new URL(String(input)).pathname).toBe(
        "/v1/assistant/active-tenant",
      );
      return Response.json({ activeTenantId, tenants: [] });
    });
    const api = new SaviaApiClient("https://api.test", "user", fetcher);
    await expect(api.findAgentOperations()).rejects.toThrow("Select an active");
    activeTenantId = 21;
    await expect(
      api.executeAgentOperation(14, "write", "savia_plugin_write", {}),
    ).rejects.toThrow("workspace changed");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("uses fixed workspace context and forwards denied writes without retrying", async () => {
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(new URL(String(input)).pathname).toBe(
          "/v1/tenants/0/agent-tools/write",
        );
        expect(init?.method).toBe("POST");
        expect(JSON.parse(String(init?.body))).toEqual({
          name: "savia_plugin_write",
          arguments: { value: "test" },
        });
        return Response.json(
          { error: { code: "FORBIDDEN", message: "Permission denied" } },
          { status: 403 },
        );
      },
    );
    const api = new SaviaApiClient("https://api.test", "user", fetcher, 0);
    await expect(
      api.executeAgentOperation(1, "write", "savia_plugin_write", {}),
    ).rejects.toThrow("workspace changed");
    expect(fetcher).not.toHaveBeenCalled();
    await expect(
      api.executeAgentOperation(0, "write", "savia_plugin_write", {
        value: "test",
      }),
    ).rejects.toThrow("403 FORBIDDEN: Permission denied");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("rejects catalog responses for a different workspace", async () => {
    const api = new SaviaApiClient(
      "https://api.test",
      "user",
      async () => Response.json({ data: { tenantId: 99, operations: [] } }),
      14,
    );
    await expect(api.findAgentOperations()).rejects.toThrow(
      "different workspace",
    );
    await expect(api.listAgentScreens()).rejects.toThrow("different workspace");
  });

  it("validates remotely without executing or returning input values or schemas", async () => {
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(new URL(String(input)).pathname).toBe(
          "/v1/tenants/14/agent-tools/validate",
        );
        expect(init?.method).toBe("POST");
        expect(new Headers(init?.headers).get("authorization")).toBe(
          "Bearer user",
        );
        expect(JSON.parse(String(init?.body))).toEqual({
          name: "savia_plugin_write",
          arguments: { body: { title: "PRIVATE INPUT" } },
        });
        return Response.json({
          data: {
            tenantId: 14,
            operation: {
              ...operation,
              name: "savia_plugin_write",
              write: true,
            },
            valid: false,
            issues: [{ schemaPath: "/body/title", rule: "type" }],
          },
        });
      },
    );
    const server = createSaviaMcpServer(
      new SaviaApiClient("https://api.test", "user", fetcher, 14),
    );
    const client = await Client.connect(server);
    try {
      const tool = (await client.listTools()).find(
        (entry) => entry.name === "savia_validate_operation",
      );
      expect(tool?.annotations?.readOnlyHint).toBe(true);
      expect(tool?.inputSchema).toMatchObject({
        additionalProperties: false,
        required: ["tenantId", "name", "arguments"],
      });
      const result = await client.callTool("savia_validate_operation", {
        tenantId: 14,
        name: "savia_plugin_write",
        arguments: { body: { title: "PRIVATE INPUT" } },
      });
      expect(result.structuredContent).toEqual({
        tenantId: 14,
        name: "savia_plugin_write",
        write: true,
        valid: false,
        issues: [{ schemaPath: "/body/title", rule: "type" }],
      });
      expect(JSON.stringify(result)).not.toContain("PRIVATE INPUT");
      expect(JSON.stringify(result)).not.toContain("inputSchema");
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally {
      await client.close();
    }
  });

  it("rejects stale workspaces and mismatched validation responses", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      expect(new URL(String(input)).pathname).toBe(
        "/v1/assistant/active-tenant",
      );
      return Response.json({ activeTenantId: 21 });
    });
    const api = new SaviaApiClient("https://api.test", "user", fetcher);
    await expect(
      api.validateAgentOperation(14, "savia_plugin_read", {}),
    ).rejects.toThrow("workspace changed");
    expect(fetcher).toHaveBeenCalledTimes(1);
    for (const response of [
      { tenantId: 21, operation },
      { tenantId: 14, operation: { ...operation, name: "savia_other" } },
    ]) {
      const mismatched = new SaviaApiClient(
        "https://api.test",
        "user",
        async () =>
          Response.json({ data: { ...response, valid: true, issues: [] } }),
        14,
      );
      await expect(
        mismatched.validateAgentOperation(14, "savia_plugin_read", {}),
      ).rejects.toThrow();
    }
  });

  it("publishes strict tool schemas and read/write hints", async () => {
    const server = createSaviaMcpServer(new SaviaApiClient("https://api.test"));
    const client = await Client.connect(server);
    try {
      const tools = await client.listTools();
      const screens = tools.find((tool) => tool.name === "savia_list_screens");
      expect(screens?.inputSchema).toMatchObject({
        additionalProperties: false,
      });
      expect(screens?.annotations?.readOnlyHint).toBe(true);
      const find = tools.find((tool) => tool.name === "savia_find_operations");
      const read = tools.find((tool) => tool.name === "savia_read_operation");
      const write = tools.find((tool) => tool.name === "savia_write_operation");
      expect(find?.inputSchema).toMatchObject({ additionalProperties: false });
      expect(read?.inputSchema).toMatchObject({
        additionalProperties: false,
        required: ["tenantId", "name", "arguments"],
      });
      expect(read?.annotations?.readOnlyHint).toBe(true);
      expect(write?.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
      });
      await expect(
        client.callTool("savia_write_operation", {
          tenantId: 14,
          name: "savia_plugin_write",
          arguments: {},
          url: "https://untrusted.test",
        }),
      ).rejects.toThrow();
    } finally {
      await client.close();
    }
  });

  it("delegates each remote MCP call with the signed-in user and fixed workspace", async () => {
    const calls: Array<{
      path: string;
      authorization: string | null;
      body?: unknown;
    }> = [];
    const apiFetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        calls.push({
          path: url.pathname,
          authorization: new Headers(init?.headers).get("authorization"),
          ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
        });
        if (url.pathname.endsWith("/agent-tools/screens")) {
          expect(Object.fromEntries(url.searchParams)).toEqual({
            q: "custom.sales",
            offset: "0",
            limit: "30",
          });
          return Response.json({
            data: {
              tenantId: 25,
              total: 1,
              nextOffset: null,
              screens: [
                {
                  id: "plugin:custom.sales",
                  operationFilter: { plugin: "custom.sales" },
                  reads: 7,
                  writes: 0,
                },
              ],
            },
          });
        }
        if (url.pathname.endsWith("/agent-tools"))
          return Response.json({
            data: {
              tenantId: 25,
              total: 1,
              nextOffset: null,
              operations: [operation],
            },
          });
        return Response.json({ data: { result: "ok" } });
      },
    );
    const env = {
      SAVIA_API_URL: "https://api.test",
      SAVIA_MCP_SHARED_SECRET: "secret",
      API: { fetch: apiFetch },
    };
    async function invoke(
      name: string,
      args: Record<string, unknown>,
      user: string,
      method: "tools/call" | "prompts/get" = "tools/call",
    ) {
      const response = await worker.fetch(
        new Request("https://mcp.test/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "x-savia-mcp-secret": "secret",
            "x-savia-user-authorization": `Bearer ${user}`,
            "x-savia-mcp-tenant-id": "25",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method,
            params: { name, arguments: args },
          }),
        }),
        env,
      );
      expect(response.status).toBe(200);
      return response.text();
    }
    const prompt = await invoke(
      "savia_operate_domain",
      {},
      "first",
      "prompts/get",
    );
    expect(prompt).toContain("savia_get_context");
    expect(prompt).toContain("savia_list_screens");
    expect(prompt).toContain("savia_find_operations");
    expect(prompt).toContain("savia_read_operation");
    expect(prompt).toContain("savia_write_operation");
    expect(prompt).toContain("savia_validate_operation");
    expect(prompt).toContain("business rules");
    expect(prompt).toContain("explicit user approval");
    expect(
      await invoke("savia_list_screens", { q: "custom.sales" }, "first"),
    ).toContain("plugin:custom.sales");
    expect(
      await invoke("savia_find_operations", { q: "plugin" }, "first"),
    ).toContain("savia_plugin_read");
    expect(
      await invoke(
        "savia_read_operation",
        { tenantId: 25, name: "savia_plugin_read", arguments: {} },
        "second",
      ),
    ).toContain("ok");
    expect(
      await invoke(
        "savia_write_operation",
        { tenantId: 26, name: "savia_plugin_write", arguments: {} },
        "second",
      ),
    ).toContain("workspace changed");
    expect(calls).toEqual([
      {
        path: "/v1/tenants/25/agent-tools/screens",
        authorization: "Bearer first",
      },
      { path: "/v1/tenants/25/agent-tools", authorization: "Bearer first" },
      {
        path: "/v1/tenants/25/agent-tools/read",
        authorization: "Bearer second",
        body: { name: "savia_plugin_read", arguments: {} },
      },
    ]);
  });
});

it("reports only the active or pinned workspace and never selects an ambiguous membership", async () => {
  const tenants = [
    { id: 14, name: "Active team" },
    { id: 25, name: "Other team" },
  ];
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ activeTenantId: 14, tenants }))
    .mockResolvedValueOnce(Response.json({ tenants }));
  const api = new SaviaApiClient("https://api.test", "user", fetcher);
  expect(await api.getAgentContext()).toEqual({
    tenantId: 14,
    label: "Active team",
    selection: "active",
  });
  expect(await api.getAgentContext()).toEqual({
    tenantId: null,
    selection: "required",
  });
  const pinned = new SaviaApiClient("https://api.test", "user", fetcher, 25);
  expect(await pinned.getAgentContext()).toEqual({
    tenantId: 25,
    selection: "fixed",
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
