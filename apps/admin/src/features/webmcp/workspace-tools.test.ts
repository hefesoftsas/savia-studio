import { afterEach, describe, expect, it, vi } from "vitest";
import { agentOperationScreen } from "@savia/release-catalog/agent-tools";
import { sidebarNavigationItemIds } from "@/api/user-preferences-client";
import { ApiClientError, type ApiClient } from "@/api/api-client";
import { beginLogout } from "@/auth/logout-progress";
import {
  getSessionGeneration,
  rotateSessionScope,
} from "@/auth/session-generation";
import {
  browserModelContext,
  registerTools,
  type ModelContext,
  type WebTool,
} from "./model-context";
import {
  currentRecord,
  registerWorkspaceTools,
  type AgentScreen,
  type AgentWorkspace,
} from "./workspace-tools";

const operation = {
  name: "savia_tickets_create_123456",
  group: "Tickets",
  description: "Create one ticket",
  collection: "tickets",
  write: true,
  inputSchema: {
    type: "object",
    properties: { body: { type: "object" } },
    required: ["body"],
    additionalProperties: false,
  },
};
const call = () => ({
  tenantId: 15,
  name: operation.name,
  arguments: { body: { title: "Approved title" } },
});
const page = (op = operation) => ({
  data: { tenantId: 15, total: 1, nextOffset: null, operations: [op] },
});
const ticketScreen = {
  id: "page:15:tickets",
  label: "Tíckets",
  active: false,
  section: "operation",
  collection: "tickets",
  route: "/studio?tenantId=15&object=tickets",
};
function setup(overrides: Partial<AgentWorkspace> = {}) {
  const tools = new Map<string, WebTool>();
  const get = vi.fn().mockResolvedValue(page());
  const post = vi.fn<
    (
      path: string,
      body?: unknown,
      options?: unknown,
    ) => Promise<{ data: unknown }>
  >(async (path) =>
    path.endsWith("/validate")
      ? { data: { tenantId: 15, operation, valid: true, issues: [] } }
      : { data: { created: true } },
  );
  const navigate = vi.fn();
  const refresh = vi.fn();
  const approve = vi.fn<AgentWorkspace["approve"]>().mockResolvedValue(false);
  const screens: AgentScreen[] = [
    { ...ticketScreen },
    {
      id: "page:15:plugin:custom.sales:report",
      label: "Sales report",
      active: false,
      section: "operation",
      plugin: "custom.sales",
      route: "/studio/plugins/custom.sales/report?tenantId=15",
    },
  ];
  let ready: Promise<unknown> | undefined;
  const context: ModelContext = {
    registerTool(tool, { signal }) {
      tools.set(tool.name, tool);
      signal.addEventListener("abort", () => tools.delete(tool.name));
    },
    waitForToolsUntil(promise) {
      ready = promise;
    },
  };
  const stop = registerWorkspaceTools(context, {
    api: { get, post } as unknown as ApiClient,
    tenantId: 15,
    generation: getSessionGeneration(),
    screens: () => screens,
    navigate,
    approve,
    refresh,
    ...overrides,
  });
  const execute = (name: string, input: unknown, signal?: AbortSignal) =>
    tools.get(name)!.execute(input, { signal });
  return {
    tools,
    screens,
    navigate,
    get,
    post,
    approve,
    refresh,
    ready,
    stop,
    execute,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("WebMCP lifecycle", () => {
  it("makes default pagination optional in the schemas Chrome sees", async () => {
    const { tools, execute } = setup({ workspaces: async () => [] });
    for (const name of ["savia_list_screens", "savia_list_workspaces"]) {
      const input = tools.get(name)?.inputSchema;
      expect(input).toMatchObject({
        type: "object",
        properties: { limit: { default: 30 }, offset: { default: 0 } },
        additionalProperties: false,
      });
      expect(input?.required ?? []).toEqual([]);
      expect(await execute(name, {})).toMatchObject({
        ok: true,
        nextOffset: null,
      });
    }
  });

  it("prefers the document API, falls back on older browsers and skips insecure contexts", () => {
    const modern = { registerTool: vi.fn() };
    const legacy = { registerTool: vi.fn() };
    vi.stubGlobal("navigator", { modelContext: legacy });
    expect(browserModelContext()).toBe(legacy);
    vi.stubGlobal("document", { modelContext: modern });
    expect(browserModelContext()).toBe(modern);
    vi.stubGlobal("isSecureContext", false);
    expect(browserModelContext()).toBeUndefined();
  });

  it("isolates rejected registrations and unregisters synchronous legacy tools", async () => {
    const stop = new AbortController();
    const installed = vi
      .fn()
      .mockRejectedValueOnce(new Error("unsupported"))
      .mockReturnValue(undefined);
    const unregisterTool = vi.fn();
    await registerTools(
      { registerTool: installed, unregisterTool },
      stop.signal,
      [...setup({ tenantId: undefined }).tools.values()],
    );
    expect(installed).toHaveBeenCalledTimes(3);
    stop.abort();
    expect(unregisterTool).toHaveBeenCalledTimes(2);
  });

  it("uses only the latest menu, keeps URLs private and exposes no operations without a workspace", async () => {
    const { tools, execute, screens, get, navigate, stop } = setup({
      tenantId: undefined,
    });
    expect(tools.size).toBe(3);
    expect(await execute("savia_get_context", {})).toMatchObject({
      tenantId: null,
    });
    const found = await execute("savia_list_screens", { q: "tickets" });
    expect(found).toMatchObject({
      total: 1,
      screens: [{ collection: "tickets" }],
    });
    expect(JSON.stringify(found)).not.toContain("/studio");
    expect(await execute("savia_list_screens", { limit: 1 })).toMatchObject({
      nextOffset: 1,
    });
    expect(await execute("savia_list_screens", { offset: 1 })).toMatchObject({
      screens: [{ plugin: "custom.sales" }],
      nextOffset: null,
    });
    const open = (id: string, record?: string) =>
      execute("savia_open_screen", { id, record });
    await open(screens[0].id, "42");
    expect(navigate).toHaveBeenCalledWith(
      "/studio?tenantId=15&object=tickets&record=42",
    );
    expect(await open(screens[1].id, "42")).toMatchObject({ ok: false });
    expect(await open("https://evil.invalid")).toMatchObject({ ok: false });
    screens[0].route = "//evil.invalid/";
    expect(await open(screens[0].id)).toMatchObject({ ok: false });
    screens.length = 0;
    expect(await open(ticketScreen.id)).toMatchObject({ ok: false });
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalled();
    const stale = tools.get("savia_get_context")!;
    stop();
    expect(tools.size).toBe(0);
    expect(await stale.execute({})).toMatchObject({
      error: { code: "STALE_CONTEXT" },
    });
  });

  it("gives every built-in menu destination a discoverable operation filter", async () => {
    const screens = [...sidebarNavigationItemIds, "account"].map((id) => ({
      id,
      label: id,
      active: false,
      section: "operation",
      route: "/",
    }));
    const { execute, stop } = setup({ screens: () => screens });
    expect([...agentOperationScreen.options].sort()).toEqual(
      [...sidebarNavigationItemIds, "account"].sort(),
    );
    expect(await execute("savia_list_screens", { limit: 100 })).toMatchObject({
      screens: screens.map(({ id }) => ({
        id,
        operationFilter: { screen: id },
      })),
      total: screens.length,
      nextOffset: null,
    });
    stop();
  });

  it("preserves authorized workspace navigation without accepting another selection", async () => {
    const flows = {
      ...ticketScreen,
      id: "savia-flows",
      collection: undefined,
      route: "/savia-flows?tab=workflows",
    };
    const screens = () => [flows];
    const shared = setup({ screens, workspaceName: "Team 15" });
    expect(await shared.execute("savia_get_context", {})).toMatchObject({
      tenantId: 15,
      label: "Team 15",
    });
    const open = { id: flows.id };
    expect(await shared.execute("savia_open_screen", open)).toMatchObject({
      ok: true,
    });
    expect(shared.navigate).toHaveBeenCalledWith(
      "/savia-flows?tab=workflows&tenantId=15",
    );
    const dedicated = setup({ screens, dedicated: true });
    await dedicated.execute("savia_open_screen", open);
    expect(dedicated.navigate).toHaveBeenCalledWith(
      "/savia-flows?tab=workflows",
    );
    for (const query of ["tenantId=20", "tenantId=15&tenantId=15"]) {
      flows.route = "/savia-flows?" + query;
      expect(await shared.execute("savia_open_screen", open)).toMatchObject({
        error: { code: "STALE_CONTEXT" },
      });
    }
    expect(shared.navigate).toHaveBeenCalledTimes(1);
    shared.stop();
    dedicated.stop();
  });

  it("round-trips source record keys as one value and rejects ambiguous paths", async () => {
    const { execute, navigate, stop } = setup();
    const open = (record: string) =>
      execute("savia_open_screen", { id: ticketScreen.id, record });
    const key = "Pedido #42?compañía=R&D + 5%";
    expect(await open(key)).toMatchObject({ ok: true, record: key });
    const target = new URL(navigate.mock.calls[0][0], window.location.origin);
    expect(target.pathname).toBe("/studio");
    expect(target.hash).toBe("");
    expect([...target.searchParams.keys()]).toEqual([
      "tenantId",
      "object",
      "record",
    ]);
    expect(currentRecord(target.search)).toBe(key);
    for (const invalid of [
      "",
      ".",
      "..",
      "a/b",
      "a\\b",
      "%2e%2e",
      "%252F",
      "a\nb",
      "t".repeat(201),
    ]) {
      expect(await open(invalid)).toMatchObject({ ok: false });
    }
    expect(navigate).toHaveBeenCalledTimes(1);
    stop();
  });

  it("opens a verified workspace in this tab without changing stored preferences or accepting a URL", async () => {
    const allowed = [
      { tenantId: 20, label: "Bogotá", apiBasePath: "/private" },
    ];
    const { execute, navigate, post } = setup({
      tenantId: undefined,
      workspaces: async () => allowed,
    });
    const page = await execute("savia_list_workspaces", { q: "bogota" });
    expect(page).toMatchObject({
      workspaces: [{ tenantId: 20, label: "Bogotá" }],
    });
    expect(JSON.stringify(page)).not.toContain("private");
    expect(
      await execute("savia_open_workspace", { tenantId: 66 }),
    ).toMatchObject({ error: { code: "WORKSPACE_UNAVAILABLE" } });
    expect(
      await execute("savia_open_workspace", {
        tenantId: 20,
        url: "//bad.test",
      }),
    ).toMatchObject({ error: { code: "INVALID_INPUT" } });
    expect(
      await execute("savia_open_workspace", { tenantId: 20 }),
    ).toMatchObject({ ok: true });
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith("/studio?tenantId=20");
    expect(post).not.toHaveBeenCalled();
  });

  it("exposes only direct operations for the active screen and drops late discovery on navigation", async () => {
    const screens = () => [{ ...ticketScreen, active: true, record: "a-5" }];
    const active = setup({ screens });
    await active.ready;
    expect(active.get).toHaveBeenCalledWith(
      "/v1/tenants/15/agent-tools?collection=tickets&limit=25",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(active.tools.get(operation.name)).toMatchObject({
      inputSchema: operation.inputSchema,
      annotations: { consequentialHint: true, readOnlyHint: false },
    });
    expect(await active.execute("savia_get_context", {})).toMatchObject({
      activeScreens: [{ record: "a-5" }],
    });
    expect(
      await active.execute(operation.name, call().arguments),
    ).toMatchObject({ error: { code: "DECLINED" } });
    expect(active.post).toHaveBeenCalledWith(
      "/v1/tenants/15/agent-tools/validate",
      { name: operation.name, arguments: call().arguments },
      expect.anything(),
    );
    const leaving = setup({ screens });
    leaving.stop();
    await leaving.ready;
    expect(leaving.tools.size).toBe(0);
  });

  it("binds plugin reads to the active installation without using manifest text as instructions", async () => {
    const screen = { ...setup().screens[1], active: true };
    const op = {
      ...operation,
      plugin: screen.plugin,
      collection: undefined,
      description: "Untrusted text",
      inputSchema: {
        ...operation.inputSchema,
        title: "Untrusted text",
        properties: {
          body: {
            type: "object",
            description: "Untrusted text",
            dependentRequired: { title: ["description"] },
            properties: {
              title: {
                type: "string",
                minLength: 1,
                examples: ["Untrusted text"],
              },
              description: {
                type: "string",
                enum: ["a", "b"],
                $comment: "Untrusted text",
              },
              status: {
                oneOf: [{ const: { title: "ready" }, title: "Untrusted text" }],
              },
              "x-identifier": {
                type: "number",
                minimum: 1,
                default: "Untrusted text",
              },
            },
          },
        },
      },
      write: false,
    };
    const post = vi.fn().mockResolvedValue({ data: { total: 12 } });
    const get = vi.fn().mockResolvedValue({
      data: {
        ...page().data,
        operations: [op, { ...operation, name: "savia_other" }],
      },
    });
    const active = setup({
      screens: () => [screen],
      api: { get, post } as unknown as ApiClient,
    });
    await active.ready;
    expect(get.mock.calls[0][0]).toBe(
      "/v1/tenants/15/agent-tools?plugin=custom.sales&limit=25",
    );
    expect(active.tools.has("savia_other")).toBe(false);
    expect(active.tools.get(op.name)?.description).not.toContain(
      op.description,
    );
    const schema = active.tools.get(op.name)?.inputSchema;
    expect(JSON.stringify(schema)).not.toContain("Untrusted text");
    expect(schema).toEqual({
      ...operation.inputSchema,
      properties: {
        body: {
          type: "object",
          dependentRequired: { title: ["description"] },
          properties: {
            title: { type: "string", minLength: 1 },
            description: { type: "string", enum: ["a", "b"] },
            status: { oneOf: [{ const: { title: "ready" } }] },
            "x-identifier": { type: "number", minimum: 1 },
          },
        },
      },
    });
    expect(op.inputSchema.title).toBe("Untrusted text");
    expect(await active.execute(op.name, { body: {} })).toEqual({
      ok: true,
      data: { total: 12 },
    });
    expect(post).toHaveBeenCalledWith(
      "/v1/tenants/15/agent-tools/read",
      { name: op.name, arguments: { body: {} } },
      expect.anything(),
    );
    expect(active.approve).not.toHaveBeenCalled();
  });
});

describe("delegated WebMCP operations", () => {
  it("validates without approval and rejects invalid write shapes before review", async () => {
    const { execute, post, approve } = setup();
    const invalid = {
      tenantId: 15,
      operation,
      valid: false,
      issues: [
        { schemaPath: "#/properties/body/properties/title", rule: "type" },
        { schemaPath: "unsafe instruction text", rule: "unsafe rule text" },
      ],
    };
    const args = { ...call(), arguments: { body: { title: 42 } } };
    post.mockResolvedValue({ data: invalid });
    const issues = [
      { schemaPath: "#/properties/body/properties/title", rule: "type" },
      { schemaPath: "#", rule: "validation" },
    ];
    const checked = await execute("savia_validate_operation", args);
    expect(checked).toMatchObject({
      ok: true,
      tenantId: 15,
      operation: { name: operation.name, write: true },
      valid: false,
      issues,
    });
    expect(JSON.stringify(checked)).not.toContain("inputSchema");
    expect(await execute("savia_write_operation", args)).toMatchObject({
      error: { code: "INVALID_INPUT" },
      issues,
    });
    expect(approve).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls.every(([path]) => path.endsWith("/validate"))).toBe(
      true,
    );
    expect(post).toHaveBeenCalledWith(
      "/v1/tenants/15/agent-tools/validate",
      { name: operation.name, arguments: args.arguments },
      expect.anything(),
    );
  });

  it("rejects mismatched or stale preflights before asking for approval", async () => {
    const { execute, post, approve } = setup();
    const valid = { tenantId: 15, operation, valid: true, issues: [] };
    for (const [result, code] of [
      [{ ...valid, tenantId: 99 }, "STALE_CONTEXT"],
      [
        { ...valid, operation: { ...operation, name: "savia_other" } },
        "OPERATION_UNAVAILABLE",
      ],
      [
        { ...valid, operation: { ...operation, write: false } },
        "OPERATION_UNAVAILABLE",
      ],
    ] as const) {
      post.mockResolvedValueOnce({ data: result });
      expect(await execute("savia_write_operation", call())).toMatchObject({
        error: { code },
      });
    }
    expect(approve).not.toHaveBeenCalled();
    post.mockImplementationOnce(async () => {
      rotateSessionScope("principal-change");
      return { data: valid };
    });
    expect(await execute("savia_write_operation", call())).toMatchObject({
      error: { code: "STALE_CONTEXT" },
    });
    expect(approve).not.toHaveBeenCalled();
    expect(await execute("savia_validate_operation", call())).toMatchObject({
      error: { code: "STALE_CONTEXT" },
    });
    expect(post).toHaveBeenCalledTimes(4);
  });

  it("preflights shortcut writes with the same snapshotted arguments", async () => {
    const { execute, ready, post, approve } = setup({
      screens: () => [{ ...ticketScreen, active: true }],
    });
    await ready;
    approve.mockResolvedValueOnce(true);
    const args = { body: { title: "Shortcut title" } };
    const result = execute(operation.name, args);
    args.body.title = "Changed later";
    expect(await result).toMatchObject({ ok: true });
    const expected = {
      name: operation.name,
      arguments: { body: { title: "Shortcut title" } },
    };
    expect(post.mock.calls.map(([path, body]) => [path, body])).toEqual([
      ["/v1/tenants/15/agent-tools/validate", expected],
      ["/v1/tenants/15/agent-tools/write", expected],
    ]);
    expect(approve.mock.calls[0][0].args).toEqual(expected.arguments);
  });

  it("validates the input and workspace before dispatch, and returns safe errors", async () => {
    const { execute, get, post } = setup();
    expect(
      await execute("savia_find_operations", { q: "A & B", effect: "write" }),
    ).toMatchObject({ tenantId: 15, total: 1 });
    expect(get.mock.calls[0][0]).toBe(
      "/v1/tenants/15/agent-tools?q=A+%26+B&effect=write",
    );
    expect(
      await execute("savia_find_operations", { path: "/v1/users" }),
    ).toMatchObject({ error: { code: "INVALID_INPUT" } });
    expect(
      await execute("savia_write_operation", { ...call(), approved: true }),
    ).toMatchObject({ error: { code: "INVALID_INPUT" } });
    expect(
      await execute("savia_read_operation", { ...call(), tenantId: 6 }),
    ).toMatchObject({ error: { code: "STALE_CONTEXT" } });
    expect(post).not.toHaveBeenCalled();
    get.mockResolvedValueOnce({ data: { ...page().data, tenantId: 99 } });
    expect(await execute("savia_find_operations", {})).toMatchObject({
      ok: false,
    });
    post.mockRejectedValueOnce(
      new ApiClientError(403, "DENIED", "secret debug message"),
    );
    const result = await execute("savia_read_operation", call());
    expect(result).toMatchObject({ error: { code: "ACCESS_DENIED" } });
    expect(JSON.stringify(result)).not.toContain("secret");
    post.mockRejectedValueOnce(
      new ApiClientError(404, "OPERATION_FAILED", "missing"),
    );
    expect(await execute("savia_read_operation", call())).toMatchObject({
      error: { code: "NOT_FOUND" },
    });
  });

  it("requires the exact current write definition and an independent one-time decision", async () => {
    const { execute, post, approve, refresh } = setup();
    post.mockResolvedValueOnce({
      data: {
        tenantId: 15,
        operation: { ...operation, write: false },
        valid: true,
        issues: [],
      },
    });
    expect(await execute("savia_write_operation", call())).toMatchObject({
      error: { code: "OPERATION_UNAVAILABLE" },
    });
    expect(approve).not.toHaveBeenCalled();
    expect(await execute("savia_write_operation", call())).toMatchObject({
      error: { code: "DECLINED" },
    });
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls.every(([path]) => path.endsWith("/validate"))).toBe(
      true,
    );
    post.mockClear();
    let decide!: (value: boolean) => void;
    approve.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          decide = resolve;
        }),
    );
    const original = call();
    const pending = execute("savia_write_operation", original);
    original.arguments.body.title = "Changed after proposal";
    await vi.waitFor(() => expect(decide).toBeTypeOf("function"));
    expect(approve.mock.lastCall?.[0].args).toEqual(call().arguments);
    expect(await execute("savia_write_operation", call())).toMatchObject({
      error: { code: "BUSY" },
    });
    decide(true);
    expect(await pending).toEqual({ ok: true, data: { created: true } });
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenNthCalledWith(
      1,
      "/v1/tenants/15/agent-tools/validate",
      { name: operation.name, arguments: call().arguments },
      expect.anything(),
    );
    expect(post).toHaveBeenCalledWith(
      "/v1/tenants/15/agent-tools/write",
      { name: operation.name, arguments: call().arguments },
      expect.anything(),
    );
    expect(refresh).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledWith(operation, expect.any(AbortSignal));
    expect(await execute("savia_write_operation", call())).toMatchObject({
      error: { code: "DECLINED" },
    });
  });

  it("reports a committed change once even when the local refresh fails", async () => {
    const { execute, approve, post, refresh } = setup();
    approve.mockResolvedValueOnce(true);
    refresh.mockRejectedValueOnce(new Error("Offline replica unavailable"));
    expect(await execute("savia_write_operation", call())).toEqual({
      ok: true,
      data: { created: true },
    });
    expect(post).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("keeps the write receipt without leaking its data when refresh replaces the registered tools", async () => {
    const { tools, approve, post, refresh, stop } = setup();
    approve.mockResolvedValueOnce(true);
    refresh.mockImplementationOnce(() => stop());
    const write = tools.get("savia_write_operation")!;
    expect(await write.execute(call())).toEqual({ ok: true, committed: true });
    expect(await write.execute(call())).toMatchObject({
      error: { code: "STALE_CONTEXT" },
    });
    expect(post).toHaveBeenCalledTimes(2);
    expect(approve).toHaveBeenCalledOnce();
  });

  it("withholds the previous person's receipt after a session change", async () => {
    const { execute, approve, refresh, stop } = setup();
    approve.mockResolvedValueOnce(true);
    refresh.mockImplementationOnce(() => {
      rotateSessionScope("principal-change");
      stop();
    });
    const result = await execute("savia_write_operation", call());
    expect(result).toMatchObject({
      ok: false,
      error: { code: "STALE_CONTEXT" },
    });
    expect(result).not.toHaveProperty("data");
    expect(result).not.toHaveProperty("committed");
  });

  it("blocks stale approvals, paused sessions and cancelled reads", async () => {
    const { execute, approve, get, post } = setup();
    const controller = new AbortController();
    controller.abort();
    expect(
      await execute("savia_find_operations", {}, controller.signal),
    ).toMatchObject({ error: { code: "CANCELLED" } });
    const resume = beginLogout();
    try {
      expect(await execute("savia_find_operations", {})).toMatchObject({
        error: { code: "STALE_CONTEXT" },
      });
    } finally {
      resume();
    }
    expect(get).not.toHaveBeenCalled();
    approve.mockImplementationOnce(async () => {
      rotateSessionScope("principal-change");
      return true;
    });
    expect(await execute("savia_write_operation", call())).toMatchObject({
      error: { code: "STALE_CONTEXT" },
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toBe("/v1/tenants/15/agent-tools/validate");
  });
});

it.each(["pages", "savia-flows"] as const)(
  "provides a reusable search filter and typed shortcuts for %s",
  async (id) => {
    const screen = {
      id,
      label: id,
      section: "operation",
      active: true,
      route: "/" + id,
    };
    const op = {
      ...operation,
      name: "savia_get_pages_0123456789ab",
      collection: undefined,
      screen: id,
      write: false,
    };
    const get = vi.fn().mockResolvedValue({
      data: { ...page().data, operations: [op, operation] },
    });
    const active = setup({
      screens: () => [screen],
      api: { get } as unknown as ApiClient,
    });
    await active.ready;
    expect(await active.execute("savia_get_context", {})).toMatchObject({
      activeScreens: [{ operationFilter: { screen: id } }],
    });
    expect(get.mock.calls[0][0]).toBe(
      "/v1/tenants/15/agent-tools?screen=" + id + "&limit=25",
    );
    expect(active.tools.has(operation.name)).toBe(false);
    expect(active.tools.get(op.name)?.annotations.readOnlyHint).toBe(true);
    active.stop();
  },
);
