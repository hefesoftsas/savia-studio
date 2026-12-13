import { createContext } from "react";
import type { Mutation } from "@/local-data/contracts";
import type { LocalWorkspace } from "@/local-data/workspaces";

export const STUDIO_TOPICS = [
  "records",
  "studio",
  "workflows",
  "settings",
  "integrations",
];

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

// Reuse the status snapshot inside the modal. It covers the global recovery
// controls while the user is looking at the just-saved record.
export const RecordRecovery = createContext<{
  problems: Mutation[];
  busy: boolean;
  failedId?: string;
  retry: (mutationId: string) => void;
} | null>(null);
