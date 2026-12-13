import type { LocalWorkspace } from "@/local-data/workspaces";
export type StudioTransport = (
  path: string,
  init?: RequestInit,
) => Promise<Response>;

export type StudioRuntime = {
  embedded: boolean;
  localWorkspace?: LocalWorkspace;
  apiBasePath?: string;
  tenantId?: number;
  sessionGeneration?: number;
  businessSetupEnabled?: boolean;
  transport?: StudioTransport;
  /** Authenticated backend transport for plugins requiring committed records. */
  pluginTransport?: StudioTransport;
  requestTransport?: StudioTransport;
  connectorApp?: string;
  connectorTransport?: StudioTransport;
  /** Authenticated private workspace transport for connector action presets. */
  connectorPresetTransport?: StudioTransport;
  publicFormTransport?: StudioTransport;
  navigate?: (query: string, replace?: boolean) => void;
};

let runtime: StudioRuntime = { embedded: false };

export function setStudioRuntime(next: StudioRuntime) {
  runtime = next;
}

export function getStudioRuntime(): StudioRuntime {
  return runtime;
}
