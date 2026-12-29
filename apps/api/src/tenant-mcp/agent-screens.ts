import type {
  SaviaAgentOperationQuery,
  SaviaAgentScreen,
  SaviaAgentScreenSummary,
} from "@savia/release-catalog/agent-tools";
import type { Tool } from "./catalog";
import { object } from "./tool-input";
import { catalogSources } from "./selection";
import { toolName } from "./tool-name";

export type AgentFocus = Pick<
  SaviaAgentOperationQuery,
  "plugin" | "collection" | "screen" | "name"
> & {
  companion?: boolean;
  assistantConfiguration?: boolean;
  externalCollections?: boolean;
  includePluginRecords?: boolean;
};

export const pluginIndexName = "savia_list_agent_plugins";

/** Collection operations already have canonical names in global search.
 * Add plugin-bound names only for that plugin, its index and exact lookups.
 * The latter includes reauthorization on execution. */
export function needsPluginRecords(focus?: AgentFocus) {
  return Boolean(
    focus?.includePluginRecords ||
    focus?.plugin ||
    focus?.name === pluginIndexName ||
    focus?.name?.startsWith("savia_plugin_record_"),
  );
}

export function pluginRecords(
  tools: Tool[],
  installed: ReadonlyMap<string, string>,
  screenObjects: ReadonlyMap<string, ReadonlySet<string>>,
) {
  const records = new Map<string, Tool[]>();
  for (const tool of tools) {
    if (!tool.collection || tool.plugin || tool.public || tool.wrap) continue;
    const group = records.get(tool.collection) ?? [];
    group.push(tool);
    records.set(tool.collection, group);
  }
  const result: Tool[] = [];
  for (const [plugin, objects] of screenObjects) {
    const version = installed.get(plugin);
    if (!version) continue;
    for (const collection of objects) {
      for (const tool of records.get(collection) ?? []) {
        const id = ["plugin-record", plugin, version, tool.id].join(":");
        const action = tool.name.replace(/^savia_|_[a-f0-9]{12}$/g, "");
        result.push({
          ...tool,
          plugin,
          coreOperationId: tool.id,
          id,
          name: toolName("plugin_record_" + action, id),
          group: "Plugin records",
          pluginRecord: true,
        });
      }
    }
  }
  return result;
}

// A focus limits discovery work. It never authorizes a route or an operation.
export function agentCatalogSources({
  plugin,
  collection,
  screen,
  name,
}: AgentFocus) {
  const sources = catalogSources(new Set());
  if (!plugin && !collection && !screen) {
    // Dynamic tools (including plugin-defined names) have a toolName digest.
    // Never guess their source from a label. Fixed operations can skip the
    // unrelated catalogs on both validation and execution, without caching ACLs.
    if (!name || /_[a-f0-9]{12}$/.test(name)) return catalogSources();
    if (name === pluginIndexName)
      return { ...sources, studio: true, plugins: undefined, solutions: true };
    if (name === "savia_list_tenant_employees")
      return { ...sources, employees: true };
    if (name === "savia_list_collection_sources")
      return { ...sources, studio: true };
    return { ...sources, core: true };
  }
  if (plugin || collection)
    return {
      ...sources,
      studio: true,
      solutions: true,
      // A record-read action may live in any enabled Store installation.
      plugins: plugin ? new Set([plugin]) : undefined,
    };
  if (screen === "savia-flows") return sources;
  if (screen === "plugin-studio")
    return { ...sources, plugins: undefined, solutions: true };
  if (screen === "virtual-employees") return { ...sources, employees: true };
  if (screen === "my-day") return { ...sources, core: true, studio: true };
  if (
    screen &&
    [
      "domain-history",
      "domain-operations",
      "domain-packages",
      "domain-sources",
      "page-administrator",
      "studio",
    ].includes(screen)
  )
    return { ...sources, studio: true };
  return { ...sources, core: true };
}

/** Only classify operations already authorized by the live catalog. */
export function operationScreen(
  tool: Tool,
  requested?: SaviaAgentScreen,
): SaviaAgentScreen | undefined {
  if (tool.plugin || tool.collection) return;
  if (tool.id === "agent:plugins") return "plugin-studio";
  const path = tool.path;
  // Some Admin screens share operations. Keep one canonical operation name
  // and a single authorization decision, including on exact-name lookup.
  if (
    requested === "users" &&
    /^\/v1\/access-control\/(?:members|assignments\/\{principalId\})$/.test(
      path,
    )
  )
    return requested;
  if (
    requested === "tenants" &&
    (/^\/v1\/tenants\/\d+(?:\/user-capacity)?$/.test(path) ||
      path === "/v1/workspace-options")
  )
    return requested;
  if (
    requested === "studio" &&
    /^\/v1\/studio\/\d+\/api\/(?:objects|collection-relations)(?:\/|$)/.test(
      path,
    )
  )
    return requested;
  if (path === "/v1/identity/me") return "account";
  if (path === "/v1/assistant/configuration") return "assistant-configuration";
  if (path === "/v1/personal-integrations/providers") return "integrations";
  if (path.endsWith("/api/settings/geocoding")) return "service-credentials";
  if (path.startsWith("/v1/savia-flows/")) return "savia-flows";
  if (
    path.startsWith("/api/notifications") ||
    path === "/v1/user-preferences/my-day-widgets"
  )
    return "my-day";
  if (path.startsWith("/api/assistant/mcp/employees"))
    return "virtual-employees";
  if (/^\/v1\/companion\/(?:sessions|recordings)(?:\/|$)/.test(path))
    return "companion-recordings";
  if (path.startsWith("/v1/access-control/")) return "access-control";
  if (path.startsWith("/v1/request-")) return "provider-credentials";
  if (path.startsWith("/v1/pages")) return "pages";
  if (
    path.startsWith("/v1/office-documents") ||
    path.startsWith("/v1/connected-office-documents")
  )
    return "office-suite";
  if (/^\/v1\/tenants\/\d+\/booking(?:\/|$)/.test(path)) return "bookings";
  if (/\/(?:dashboard-layout|my-day-widget-capabilities)$/.test(path))
    return "dashboard";
  if (path.startsWith("/v1/tenants/") || path === "/v1/workspace-options")
    return "tenant-branding";
  if (!path.startsWith("/v1/studio/")) return;
  if (/\/api\/(?:notifications|workflow-inbox)(?:\/|$)/.test(path))
    return "my-day";
  if (/\/api\/(?:solutions|extensions)(?:\/|$)/.test(path))
    return "domain-packages";
  if (path.endsWith("/api/audit")) return "domain-history";
  if (path.includes("/api/workflow")) return "domain-operations";
  if (
    /\/api\/(?:collection-(?:catalog|bindings)|crm-workspace|sources)(?:\/|$)/.test(
      path,
    )
  )
    return "domain-sources";
  if (/\/api\/(objects|collection-relations)(?:\/|$)/.test(path))
    return "page-administrator";
}

/** Build an inventory from one authorized snapshot. No menu labels,
 * credentials, input schemas or record values are needed to pick a filter. */
export function screenInventory(visible: Tool[]) {
  const entries = new Map<string, SaviaAgentScreenSummary>();
  function count(
    tool: Tool,
    id: string,
    operationFilter: SaviaAgentScreenSummary["operationFilter"],
  ) {
    const entry = entries.get(id) ?? {
      id,
      operationFilter,
      reads: 0,
      writes: 0,
    };
    if (tool.write) entry.writes++;
    else entry.reads++;
    entries.set(id, entry);
  }
  for (const tool of visible) {
    const { plugin, collection, pluginRecord } = tool;
    if (plugin) count(tool, "plugin:" + plugin, { plugin });
    // An alias lives in its plugin's search. The collection already has
    // the same host operation under its canonical name.
    if (collection && !pluginRecord)
      count(tool, "collection:" + collection, { collection });
    if (plugin || collection) continue;
    const screen = operationScreen(tool);
    if (screen) count(tool, screen, { screen });
    for (const alias of ["tenants", "users", "studio"] as const)
      if (operationScreen(tool, alias) === alias)
        count(tool, alias, { screen: alias });
  }
  return [...entries.values()].sort(
    (a, b) =>
      Number(a.id.includes(":")) - Number(b.id.includes(":")) ||
      a.id.localeCompare(b.id),
  );
}

/** Summarize the caller's already-filtered operations. This avoids leaking
 * installed packages, configuration or actions outside the current grant. */
export function pluginIndex(visible: Tool[]): Tool {
  const groups = new Map<
    string,
    { plugin: string; reads: number; writes: number; collections: Set<string> }
  >();
  for (const { plugin, write, collection, pluginRecord } of visible) {
    if (!plugin) continue;
    const counts = groups.get(plugin) ?? {
      plugin,
      reads: 0,
      writes: 0,
      collections: new Set<string>(),
    };
    if (pluginRecord && collection) counts.collections.add(collection);
    if (write) counts.writes++;
    else counts.reads++;
    groups.set(plugin, counts);
  }
  const plugins = [...groups.values()]
    .sort((a, b) => a.plugin.localeCompare(b.plugin))
    .map(({ collections, ...counts }) => ({
      ...counts,
      ...(collections.size ? { collections: [...collections].sort() } : {}),
    }));
  return {
    id: "agent:plugins",
    name: pluginIndexName,
    description:
      "List enabled plugins, accessible screen collections and operation counts. Pass a returned plugin ID to savia_find_operations.",
    group: "Plugins",
    write: false,
    method: "GET",
    path: "",
    inputSchema: object(),
    execute: async () => ({ plugins }),
  };
}
