import type { SolutionAction } from "../solutions/mcp/types";
import { studioPluginHref } from "@savia/studio-shared/plugin-screens";
import type { PluginMcpProfile } from "../studio/plugin-mcp-catalog";
import type { readAvailability } from "../routes/workspace-options";
import { operationScreen, pluginRecords } from "./agent-screens";
import type { Tool } from "./catalog";
import { companionTools } from "./companion-tools";
import { myDayAgendaTool } from "./my-day-agenda";
import { personalTools } from "./personal-tools";
import { object } from "./tool-input";
import { toolName } from "./tool-name";

export type TenantMcpFeatures = {
  companion?: boolean;
  releaseAction?: SolutionAction;
  waitUntil?: (job: Promise<void>) => void;
};

type PluginContext = {
  db: D1Database;
  tenantId: number;
  principalId: string;
  manager: boolean;
  features: TenantMcpFeatures;
  availability?: Awaited<ReturnType<typeof readAvailability>>;
  office: boolean;
  canEditWidgets: boolean;
  installed: ReadonlyMap<string, string>;
  profiles: ReadonlyMap<string, PluginMcpProfile>;
  screenObjects?: ReadonlyMap<string, ReadonlySet<string>>;
  includeInfo: boolean;
};

/** Only bind host operations to validated installations. Plugin metadata never
 * supplies an executable path, a query, or permission to access a record. */
export function tenantPluginTools(core: Tool[], context: PluginContext) {
  const {
    db,
    tenantId,
    principalId,
    manager,
    features,
    availability,
    office,
    canEditWidgets,
    installed,
    profiles,
    screenObjects,
    includeInfo,
  } = context;
  const tools: Tool[] = [];
  const presets: { name: string; plugin: string; operations: string[] }[] = [];
  const grouped = new Map<string, Tool[]>();
  function add(plugin: string, tool: Tool) {
    const group = grouped.get(plugin) ?? [];
    group.push(tool);
    grouped.set(plugin, group);
  }

  if (screenObjects?.size) {
    const records = core.filter((tool) =>
      /^\/v1\/studio\/\d+\/api\/records\/[a-z][a-z0-9_]*(?:\/\{id\})?$/.test(
        tool.path,
      ),
    );
    for (const tool of pluginRecords(records, installed, screenObjects)) {
      if (tool.plugin && !profiles.get(tool.plugin)?.personalScreen)
        add(tool.plugin, {
          ...tool,
          description: tool.collection + " · " + tool.description,
        });
    }
  }

  const declared = new Set(core.map((tool) => tool.plugin));
  for (const [plugin, profile] of profiles) {
    const { version, personalScreen: screen } = profile;
    if (screen && availability) {
      const bind = (tool: Tool, alias = false) => {
        const id = ["personal", plugin, version, tool.id].join(":");
        add(plugin, {
          ...tool,
          id,
          plugin,
          ...(alias
            ? {
                coreOperationId: tool.id,
                name: toolName(
                  tool.name.replace(/^savia_|_[a-f0-9]{12}$/g, ""),
                  id,
                ),
              }
            : {}),
        });
      };
      if (screen === "my-day" && availability["my-day"]) {
        for (const tool of personalTools(
          tenantId,
          false,
          screen,
          canEditWidgets,
          true,
        ))
          bind(tool);
        bind(myDayAgendaTool(db, tenantId, principalId));
      }
      if (screen === "companion-recordings" && features.companion)
        for (const tool of companionTools(availability[screen], screen))
          bind(tool);
      if (screen === "office-suite" && office)
        for (const tool of personalTools(tenantId, true, screen)) bind(tool);
      // These routes have already passed the workspace and module checks in
      // the core catalog. Old servers can still use their original operation IDs.
      if (
        screen === "bookings" ||
        screen === "pages" ||
        screen === "office-suite"
      )
        for (const tool of core)
          if (operationScreen(tool) === screen) bind(tool, true);
    }
    // A UI-only installation can be inspected by workspace managers. Return
    // only version and host-built navigation paths, never configuration, HTML,
    // untrusted descriptions, connectors, or hidden pages.
    if (
      includeInfo &&
      manager &&
      !screen &&
      !declared.has(plugin) &&
      !grouped.has(plugin)
    ) {
      const id = ["plugin-info", plugin, version, "read"].join(":");
      add(plugin, {
        id,
        plugin,
        name: toolName("inspect_" + plugin, id),
        description:
          "Read the installed plugin version and visible screen paths for " +
          plugin +
          ".",
        group: profile.name,
        write: false,
        method: "GET",
        path: "",
        inputSchema: object(),
        execute: async () => ({
          plugin,
          version,
          screens: profile.pages.map(({ id, path }) => ({
            id,
            path: studioPluginHref(tenantId, { pluginId: plugin, path }),
          })),
        }),
      });
    }
    const operations = grouped.get(plugin);
    if (!operations?.length) continue;
    for (const tool of operations) tools.push({ ...tool, group: profile.name });
    const reads = operations
      .filter((tool) => !tool.write)
      .map((tool) => tool.id);
    if (reads.length)
      presets.push({ name: profile.name, plugin, operations: reads });
  }
  return { tools, presets };
}
