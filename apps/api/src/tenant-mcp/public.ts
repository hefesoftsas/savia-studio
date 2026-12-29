import { catalogSources } from "./selection";
import { publicCoreTools } from "./public-core";
import { loadPluginMcpCatalog } from "../studio/plugin-mcp-catalog";
import type { Tool } from "./catalog";
import { solutionMcp } from "./solutions";
import { toolName } from "./tool-name";

type Installed = Awaited<ReturnType<typeof loadPluginMcpCatalog>>;
export type PublicTool = Tool & {
  public: true;
  write: false;
  execute: NonNullable<Tool["execute"]>;
};

/** The anonymous path never constructs a Savia identity or an API request. */
export async function publicCatalog(
  db: D1Database,
  tenant: string,
  origin: string,
  catalog?: Installed,
  allowed?: ReadonlySet<string>,
) {
  const sources = catalogSources(allowed);
  const [{ installed, servers }, tools] = await Promise.all([
    catalog ?? loadPluginMcpCatalog(db, tenant, undefined, sources.plugins),
    sources.publicCore
      ? publicCoreTools(db, tenant, origin)
      : ([] as PublicTool[]),
  ]);
  const presets: { name: string; plugin: string; operations: string[] }[] = [];
  for (const [plugin, version] of installed) {
    const solution = await solutionMcp(plugin, version);
    if (!solution?.publicOperations) continue;
    const groups = new Map<string, string[]>();
    for (const op of solution.publicOperations) {
      const group = op.group ?? solution.group;
      const ids = groups.get(group) ?? [];
      const id = ["public", plugin, version, op.id, "read"].join(":");
      tools.push({
        id,
        name: toolName(op.id, id),
        plugin,
        description: op.description,
        group,
        public: true,
        write: false,
        method: "POST",
        path: "",
        wrap: "plugin",
        inputSchema: op.inputSchema,
        maxStringLength: op.maxStringLength,
        execute: (input) => op.execute({ db, tenant, origin }, input),
      });
      ids.push(id);
      groups.set(group, ids);
    }
    for (const [name, operations] of groups)
      presets.push({ name, plugin, operations });
  }
  for (const server of servers) {
    const operations: string[] = [];
    for (const tool of server.tools) {
      const render = tool.publicTemplate;
      if (!render || tool.write || tool.inputSchema.additionalProperties)
        continue;
      const id = [
        "template",
        server.id,
        server.version,
        tool.name,
        tool.actionId,
        "read",
      ].join(":");
      // Render in memory. Calling the authenticated action route would create
      // run receipts and persist potentially sensitive user-provided input.
      tools.push({
        id,
        name: toolName(tool.name, id),
        plugin: server.plugin,
        label: tool.label,
        description: tool.description,
        group: server.label,
        public: true,
        write: false,
        method: "POST",
        path: "",
        wrap: "plugin",
        inputSchema: tool.inputSchema,
        execute: async (input) => render(input),
      });
      operations.push(id);
    }
    if (operations.length)
      presets.push({ name: server.label, plugin: server.plugin, operations });
  }
  return { tools, presets };
}
