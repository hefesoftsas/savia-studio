import type { AccessPolicy } from "@savia/studio-shared/access-control";
import type { StoreMcpInputSchema } from "@savia/studio-shared/plugin-mcp";

// Only modules included in the API build can implement these operations.
// Store uploads never provide server-side code or choose an execution path.
export type SolutionContext = {
  db: D1Database;
  tenant: string;
  principal: string;
  manager: boolean;
  policy?: AccessPolicy;
};

export type SolutionOperation = {
  id: string;
  description: string;
  write: boolean;
  group?: string;
  clientDraft?: boolean;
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
