import {
  canReadCollectionPage,
  policyFor,
  queryAccessFields,
} from "@savia/studio-server/access-authorization";
import type { AccessPolicy } from "@savia/studio-shared/access-control";
import {
  recordReadMcpInputSchema,
  type StoreMcpInputSchema,
} from "@savia/studio-shared/plugin-mcp";
import {
  pluginStoreManifestSchema,
  registryStoreJsonSchema,
  renderSimulationOutput,
  pluginMcpEffect,
  sanitizeAssistantCopy,
  storeJsonSchema,
  storeMcpActions,
  type StoreAction,
  type StoreJson,
  type StoreScreen,
} from "@savia/studio-shared/plugin-store";

type OpenInputSchema = {
  type: "object";
  properties: Record<string, never>;
  additionalProperties: true;
};

export type PluginMcpTool = {
  name: string;
  actionId: string;
  collection?: string;
  label?: string;
  description: string;
  method: "POST";
  path: string;
  inputSchema: StoreMcpInputSchema | OpenInputSchema;
  write: boolean;
  publicTemplate?: (input: Record<string, unknown>) => unknown;
};

export type PluginMcpServer = {
  id: string;
  label: string;
  description: string;
  plugin: string;
  version: string;
  tools: PluginMcpTool[];
};

type InstalledPluginRow = {
  id: string;
  version: string;
  manifest: string;
  store_json: string | null;
};

export type PluginMcpProfile = {
  name: string;
  version: string;
  personalScreen?: StoreJson["personalScreen"];
  pages: { id: string; path: string }[];
};

const personalPluginIds = new Set(
  storeJsonSchema.shape.personalScreen
    .unwrap()
    .options.map((screen) => "custom.personal-" + screen),
);

function canExpose(action: StoreAction, policy?: AccessPolicy): boolean {
  if (action.kind !== "record-read")
    return pluginMcpEffect(action) !== undefined;
  if (!policy) return true;
  const grants = policy.grants.filter(
    (grant) =>
      grant.resource === `collection:${action.object}` &&
      grant.action === "read",
  );
  if (!grants.length) return false;
  const fields = new Set(queryAccessFields(policy, action.object));
  return action.fields.every((field) => fields.has(field));
}

function actionPath(plugin: string, action: StoreAction): string {
  const route =
    action.kind === "record-read"
      ? "record-reads"
      : pluginMcpEffect(action) === "read"
        ? "mcp-reads"
        : "actions";
  return `/api/extensions/${encodeURIComponent(plugin)}/${route}/${encodeURIComponent(action.id)}`;
}

/** Transform only validated, installed artifacts into fixed server-side routes. */
export function pluginMcpServersForInstallation(
  row: InstalledPluginRow,
  policy?: AccessPolicy,
  installed?: Map<string, string>,
  screenObjects?: Map<string, Set<string>>,
  profiles?: Map<string, PluginMcpProfile>,
): PluginMcpServer[] {
  // An installed screen can expose its collection through the host's existing
  // record operations. A screen never supplies its own method, URL or grant.
  function collectInstallation(
    label: string,
    {
      screens,
      personalScreen,
    }: { screens: StoreScreen[]; personalScreen?: StoreJson["personalScreen"] },
  ) {
    installed?.set(row.id, row.version);
    if (!screenObjects && !profiles) return;
    const objects = new Set<string>();
    const pages: PluginMcpProfile["pages"] = [];
    for (const screen of screens) {
      if (screen.hidden) continue;
      const name = screen.object;
      if (name && policy && !canReadCollectionPage(policy, name)) continue;
      if (name) objects.add(name);
      if ("id" in screen) pages.push({ id: screen.id, path: screen.path });
    }
    if (objects.size) screenObjects?.set(row.id, objects);
    if (
      personalPluginIds.has(row.id) &&
      row.id !== "custom.personal-" + personalScreen
    )
      return;
    profiles?.set(row.id, {
      name: sanitizeAssistantCopy(label, 100) || row.id,
      version: row.version,
      personalScreen:
        personalScreen && row.id === "custom.personal-" + personalScreen
          ? personalScreen
          : undefined,
      pages,
    });
  }
  let manifest;
  let config;
  try {
    manifest = pluginStoreManifestSchema.parse(JSON.parse(row.manifest));
    if (manifest.id !== row.id || manifest.version !== row.version) return [];
    // Store ZIPs may omit store.json. A valid manifest permits inspection
    // only, never action dispatch or a trusted solution handler.
    if (row.store_json === null) {
      if (!personalPluginIds.has(row.id))
        profiles?.set(row.id, {
          name: sanitizeAssistantCopy(manifest.label, 100) || row.id,
          version: row.version,
          pages: [],
        });
      return [];
    }
    const raw = JSON.parse(row.store_json);
    const parsed = storeJsonSchema.safeParse(raw);
    if (!parsed.success) {
      // A registry package can also declare hosted/runner actions. Those
      // are never dispatchable via Store presets. Only release-owned
      // operations for a matching installation may be offered.
      const registry = registryStoreJsonSchema.safeParse(raw);
      if (registry.success) {
        collectInstallation(manifest.label, registry.data);
      }
      return [];
    }
    config = parsed.data;
  } catch {
    return [];
  }

  // Trusted release operations have their own field requirements. They do
  // not depend on permission to use a separate Store summary action.
  collectInstallation(manifest.label, config);
  const actions = new Map(config.actions.map((action) => [action.id, action]));
  // Ambiguous action identifiers cannot be safely mapped to an endpoint.
  const duplicates = new Set<string>();
  const seen = new Set<string>();
  for (const action of config.actions) {
    if (seen.has(action.id)) duplicates.add(action.id);
    seen.add(action.id);
  }
  const available = (id: string) => {
    const action = actions.get(id);
    return action && !duplicates.has(id) && canExpose(action, policy)
      ? action
      : undefined;
  };

  const servers: PluginMcpServer[] = [];
  for (const preset of config.mcpServers ?? []) {
    const tools: PluginMcpTool[] = [];
    for (const tool of preset.tools) {
      const action = available(tool.actionId);
      if (!action) continue;
      const write = pluginMcpEffect(action) === "write";
      // Recheck the effect at serving time, including for older artifacts.
      if (write !== tool.write) continue;
      tools.push({
        name: tool.name,
        actionId: action.id,
        label: tool.title ?? ("mcp" in action ? action.mcp?.label : undefined),
        ...(action.kind === "record-read" ? { collection: action.object } : {}),
        description: tool.description,
        method: "POST",
        path: actionPath(row.id, action),
        inputSchema: tool.inputSchema,
        ...(tool.public && action.kind === "simulation" && !write
          ? {
              publicTemplate: (input: Record<string, unknown>) =>
                renderSimulationOutput(action.output, input),
            }
          : {}),
        write,
      });
    }
    if (tools.length)
      servers.push({
        id: `${row.id}/${preset.id}`,
        label: preset.label,
        description: preset.description,
        plugin: row.id,
        version: row.version,
        tools,
      });
  }

  const legacyTools: PluginMcpTool[] = [];
  for (const entry of storeMcpActions(row.id, config)) {
    const action = available(entry.id);
    if (!action) continue;
    legacyTools.push({
      name: action.id,
      actionId: action.id,
      ...(action.kind === "record-read" ? { collection: action.object } : {}),
      label:
        "mcp" in action && action.mcp
          ? sanitizeAssistantCopy(action.mcp.label, 100)
          : undefined,
      description: entry.summary,
      method: "POST",
      path: actionPath(row.id, action),
      inputSchema:
        action.kind === "record-read"
          ? recordReadMcpInputSchema
          : { type: "object", properties: {}, additionalProperties: true },
      write: false,
    });
  }
  if (legacyTools.length) {
    const label = sanitizeAssistantCopy(manifest.label, 100) || row.id;
    servers.push({
      id: row.id,
      label,
      description: `Read-only tools from ${label}.`,
      plugin: row.id,
      version: row.version,
      tools: legacyTools,
    });
  }
  return servers;
}

function missingStoreTable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    /(?:no such (?:table|column)|(?:table|relation|column) .+ does not exist)/i.test(
      message,
    ) &&
    /(?:plugin_store_artifacts|store_json|studio_extension_installations)/i.test(
      message,
    )
  );
}

/** Query the installed version only. An upload or disabled installation is never exposed. */
export async function loadPluginMcpCatalog(
  db: D1Database,
  tenant: string,
  policy: AccessPolicy | undefined = policyFor(db),
  selected?: ReadonlySet<string>,
  screenObjects?: Map<string, Set<string>>,
  profiles?: Map<string, PluginMcpProfile>,
) {
  const installed = new Map<string, string>();
  if (selected?.size === 0)
    return { installed, servers: [] as PluginMcpServer[] };
  // Leave room for the tenant parameter under D1's bound parameter limit.
  const ids = selected && selected.size < 100 ? [...selected] : [];
  let rows: InstalledPluginRow[];
  try {
    const result = await db
      .prepare(
        `SELECT i.id,i.version,i.manifest,a.store_json
         FROM studio_extension_installations i
         JOIN plugin_store_artifacts a
           ON a.tenant_id=i.tenant_id AND a.id=i.id AND a.version=i.version
         WHERE i.tenant_id=? AND i.enabled=1
         ${ids.length ? "AND i.id IN (" + ids.map(() => "?").join(",") + ")" : ""}
         ORDER BY i.id`,
      )
      .bind(tenant, ...ids)
      .all<InstalledPluginRow>();
    rows = selected
      ? result.results.filter((row) => selected.has(row.id))
      : result.results;
  } catch (error) {
    if (missingStoreTable(error)) return { installed, servers: [] };
    throw error;
  }
  const servers = rows.flatMap((row) =>
    pluginMcpServersForInstallation(
      row,
      policy,
      installed,
      screenObjects,
      profiles,
    ),
  );
  return { installed, servers };
}
