import { describe, expect, it, vi } from "vitest";
import type { AccessPolicy } from "@savia/studio-shared/access-control";
import {
  loadPluginMcpCatalog,
  pluginMcpServersForInstallation,
} from "./plugin-mcp-catalog";

const manifest = {
  format: "savia.extension",
  formatVersion: 1,
  id: "custom.tasks",
  version: "1.0.0",
  label: "Tasks",
  description: "Task tools.",
  apiVersion: 1,
};
const store = {
  format: "savia.store",
  formatVersion: 1,
  screens: [{ object: "tasks" }],
  actions: [
    {
      id: "task-status",
      kind: "record-read",
      object: "tasks",
      fields: ["status"],
      mcp: { label: "Status", summary: "Read task status." },
    },
    {
      id: "example",
      kind: "simulation",
      output: { ok: true },
      mcp: { label: "Example", summary: "Return an example." },
    },
  ],
  mcpServers: [
    {
      id: "operations",
      label: "Task operations",
      description: "Read task information.",
      tools: [
        {
          name: "status",
          actionId: "task-status",
          description: "Read task status.",
          write: false,
          inputSchema: {
            type: "object",
            properties: { recordId: { type: "string" } },
            required: ["recordId"],
          },
        },
      ],
    },
  ],
};
const row = {
  id: manifest.id,
  version: manifest.version,
  manifest: JSON.stringify(manifest),
  store_json: JSON.stringify(store),
};
const policy: AccessPolicy = {
  principalId: "user",
  scope: "tenant:1",
  revision: 1,
  grants: [
    {
      id: "read",
      roleId: "reader",
      resource: "collection:tasks",
      action: "read",
      predicate: { all: true },
      fields: ["status"],
    },
  ],
};

describe("plugin MCP catalog", () => {
  it("maps presets and existing read actions to fixed routes", () => {
    const servers = pluginMcpServersForInstallation(row, policy);
    expect(servers.map((server) => server.id)).toEqual([
      "custom.tasks/operations",
      "custom.tasks",
    ]);
    expect(servers.every((server) => server.version === "1.0.0")).toBe(true);
    expect(servers[0].tools[0]).toMatchObject({
      name: "status",
      actionId: "task-status",
      collection: "tasks",
      method: "POST",
      path: "/api/extensions/custom.tasks/record-reads/task-status",
      write: false,
    });
    expect(servers[1].tools.map((tool) => tool.path)).toEqual([
      "/api/extensions/custom.tasks/record-reads/task-status",
      "/api/extensions/custom.tasks/mcp-reads/example",
    ]);
  });

  it("filters record projections against the caller's field grants", () => {
    const servers = pluginMcpServersForInstallation(row, {
      ...policy,
      grants: [],
    });
    expect(servers).toHaveLength(1);
    expect(servers[0].tools.map((tool) => tool.actionId)).toEqual(["example"]);
    const withoutField = {
      ...policy,
      grants: [{ ...policy.grants[0], fields: ["other"] }],
    };
    expect(
      pluginMcpServersForInstallation(row, withoutField)[0].tools[0].actionId,
    ).toBe("example");
  });

  it("rejects corrupt and mismatched installed artifacts", () => {
    expect(
      pluginMcpServersForInstallation({ ...row, version: "2.0.0" }),
    ).toEqual([]);
    expect(
      pluginMcpServersForInstallation({ ...row, id: "custom.other" }),
    ).toEqual([]);
    expect(
      pluginMcpServersForInstallation({ ...row, store_json: "invalid" }),
    ).toEqual([]);
  });

  it("queries only enabled installations and the installed artifact version for the tenant", async () => {
    const bind = vi.fn(() => ({ all: async () => ({ results: [row] }) }));
    const prepare = vi.fn((_sql: string) => ({ bind }));
    const db = { prepare } as unknown as D1Database;
    const { servers, installed } = await loadPluginMcpCatalog(
      db,
      "tenant:1",
      policy,
    );
    expect(installed.get("custom.tasks")).toBe("1.0.0");
    expect(servers).toHaveLength(2);
    expect(bind).toHaveBeenCalledWith("tenant:1");
    const sql = prepare.mock.calls[0]?.[0];
    expect(sql).toContain("a.tenant_id=i.tenant_id");
    expect(sql).toContain("a.version=i.version");
    expect(sql).toContain("i.enabled=1");
  });
});
