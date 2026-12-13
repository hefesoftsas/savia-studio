import { apiFetch } from "./api";
import type { StudioRuntime } from "./runtime";

export type ConnectorAction = {
  flowId: string;
  name: string;
  versionId: string;
  inputs: string[];
};
export type Connector = {
  id: string;
  name: string;
  revision: string;
  actions: ConnectorAction[];
  sharedButtons?: ConnectorActionPreset[];
  allowLive: boolean;
  permission: "manage" | "read" | "execute";
};
export type ConnectorActionPreset = {
  sharedName?: string;
  name: string;
  connectorId: string;
  connectorRevision: string;
  actionId: string;
  actionVersionId: string;
  inputMappings: Array<{ input: string; field: string }>;
  outputMappings: Array<{ path: string; field: string }>;
  mode: "mock" | "live";
};

const snapshotCache = new WeakMap<
  StudioRuntime,
  Map<
    string,
    Promise<{ presets: ConnectorActionPreset[]; connectors: Connector[] }>
  >
>();

export function clearConnectorActionConfigurationCache(runtime: StudioRuntime) {
  snapshotCache.delete(runtime);
}

export function loadConnectorActionConfiguration(
  runtime: StudioRuntime,
  collection: string,
  tenantId: number,
) {
  let cache = snapshotCache.get(runtime);
  if (!cache) {
    cache = new Map();
    snapshotCache.set(runtime, cache);
  }
  const key = `${runtime.connectorApp ?? "studio"}:${runtime.sessionGeneration ?? 0}:${tenantId}:${collection}`;
  const existing = cache.get(key);
  if (existing) return existing;
  const query = `?tenant=${encodeURIComponent(`tenant:${tenantId}`)}`;
  const pending = Promise.all([
    readConnectorActionPresets(runtime, collection, tenantId),
    runtime.connectorTransport
      ? apiFetch<Connector[]>(
          query +
            "&app=" +
            encodeURIComponent(runtime.connectorApp ?? "studio") +
            "&collection=" +
            encodeURIComponent(collection),
          { method: "GET" },
          runtime.connectorTransport,
        )
      : Promise.resolve([]),
  ]).then(([presets, catalog]) => ({
    presets: [
      ...presets,
      ...catalog.flatMap((connector) =>
        ["manage", "execute"].includes(connector.permission)
          ? (connector.sharedButtons ?? [])
              .filter(isConnectorActionPreset)
              .map((button) => ({
                ...button,
                sharedName: button.name,
                name: "Equipo · " + connector.id + " · " + button.name,
              }))
          : [],
      ),
    ],
    connectors: catalog.filter(
      (connector) =>
        ["execute", "manage"].includes(connector.permission) &&
        connector.actions?.length,
    ),
  }));
  cache.set(key, pending);
  void pending.catch(() => {
    if (cache?.get(key) === pending) cache.delete(key);
  });
  return pending;
}

function invalidateSnapshot(
  runtime: StudioRuntime,
  collection: string,
  tenantId: number,
) {
  const key = `${runtime.connectorApp ?? "studio"}:${runtime.sessionGeneration ?? 0}:${tenantId}:${collection}`;
  snapshotCache.get(runtime)?.delete(key);
}

const presetsPath = (collection: string, tenantId: number) =>
  `/workspace/${encodeURIComponent(`buttons:${collection}`)}?tenant=${encodeURIComponent(`tenant:${tenantId}`)}`;

export async function readConnectorActionPresets(
  runtime: StudioRuntime,
  collection: string,
  tenantId: number,
): Promise<ConnectorActionPreset[]> {
  if (!runtime.connectorPresetTransport) return [];
  const response = await apiFetch<{ value?: unknown }>(
    presetsPath(collection, tenantId),
    { method: "GET" },
    runtime.connectorPresetTransport,
  );
  return Array.isArray(response?.value)
    ? response.value.filter(isConnectorActionPreset)
    : [];
}

export async function writeConnectorActionPresets(
  runtime: StudioRuntime,
  collection: string,
  tenantId: number,
  presets: ConnectorActionPreset[],
) {
  if (!runtime.connectorPresetTransport)
    throw new Error("No está disponible el almacenamiento privado.");
  await apiFetch(
    presetsPath(collection, tenantId),
    {
      method: "PUT",
      body: JSON.stringify(presets.filter((item) => !item.sharedName)),
    },
    runtime.connectorPresetTransport,
  );
  invalidateSnapshot(runtime, collection, tenantId);
  if (typeof window !== "undefined")
    window.dispatchEvent(
      new CustomEvent("studio-connector-presets-changed", {
        detail: { collection, tenantId },
      }),
    );
}

export function isConnectorActionPreset(
  value: unknown,
): value is ConnectorActionPreset {
  if (!value || typeof value !== "object") return false;
  const preset = value as Partial<ConnectorActionPreset>;
  return (
    typeof preset.name === "string" &&
    !!preset.name.trim() &&
    typeof preset.connectorId === "string" &&
    typeof preset.connectorRevision === "string" &&
    typeof preset.actionId === "string" &&
    typeof preset.actionVersionId === "string" &&
    (preset.mode === "mock" || preset.mode === "live") &&
    Array.isArray(preset.inputMappings) &&
    preset.inputMappings.every(
      (mapping) =>
        !!mapping &&
        typeof mapping.input === "string" &&
        typeof mapping.field === "string",
    ) &&
    Array.isArray(preset.outputMappings) &&
    preset.outputMappings.every(
      (mapping) =>
        !!mapping &&
        typeof mapping.path === "string" &&
        typeof mapping.field === "string",
    )
  );
}
