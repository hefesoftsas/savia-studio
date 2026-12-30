import type {
  ExtensionActionContext,
  ExtensionActionExecutor,
} from "@savia/studio-shared/extension-runtime";
import type { AccessPolicy } from "@savia/studio-shared/access-control";
import type { StoreMcpInputSchema } from "@savia/studio-shared/plugin-mcp";

/** A deployment supplies a single action, never a service binding or credentials. */
export type SolutionAction = Pick<
  ExtensionActionContext,
  "extensionId" | "actionId" | "connectionId"
> & {
  executor: ExtensionActionExecutor & {
    availableTargets?: (
      identity: Pick<ExtensionActionContext, "tenantId" | "principalId">,
    ) => Promise<readonly string[]>;
  };
};

// Only modules included in the API build can implement these operations.
// Store uploads never provide server-side code or choose an execution path.
export type SolutionContext = {
  db: D1Database;
  tenant: string;
  principal: string;
  manager: boolean;
  policy?: AccessPolicy;
  /** Availability is informational. Authorization still runs for every call. */
  availableOperations?: ReadonlySet<string>;
  /** Selected actions that require a new OAuth grant before execution. */
  pendingWriteConsent?: ReadonlySet<string>;
  /** The release can report configured targets without exposing credentials. */
  availableTargets?: () => Promise<readonly string[]>;
  /** Allow a claimed external operation to settle even if its caller disconnects. */
  waitUntil?: (job: Promise<void>) => void;
  /** Only bound to a matching, explicitly declared write operation. */
  executeAction?: (
    runId: string,
    input: Record<string, unknown>,
  ) => ReturnType<ExtensionActionExecutor["execute"]>;
};

export type SolutionOperation = {
  id: string;
  description: string;
  write: boolean;
  /** A trusted write may advertise its schema for incremental OAuth consent. */
  requestWriteScope?: true;
  group?: string;
  clientDraft?: boolean;
  externalAction?: string;
  canAccess?: (context: SolutionContext) => boolean;
  inputSchema: StoreMcpInputSchema;
  // When present the host supplies only these authorized fields, by recordId.
  record?: { collection: string; fields: readonly string[]; key?: string };
  execute(
    context: SolutionContext,
    input: Record<string, unknown>,
    record?: Record<string, unknown>,
  ): Promise<unknown>;
};

/** Public handlers have no identity, credentials or general API dispatcher. */
export type PublicSolutionContext = Pick<SolutionContext, "db" | "tenant"> & {
  origin: string;
};
export type PublicSolutionOperation = Pick<
  SolutionOperation,
  "id" | "description" | "group" | "inputSchema"
> & {
  /** A trusted form may accept longer free-text answers. Capped at 12,000. */
  maxStringLength?: number;
  execute(
    context: PublicSolutionContext,
    input: Record<string, unknown>,
  ): Promise<unknown>;
};

export type SolutionMcp = {
  plugin: string;
  version: string;
  group: string;
  operations: readonly SolutionOperation[];
  publicOperations?: readonly PublicSolutionOperation[];
};
