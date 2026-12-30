import { accessRecord } from "@savia/studio-server/access-authorization";
import {
  assertLocalCollection,
  getRecord,
} from "@savia/studio-server/services";
import { decideRecord } from "@savia/studio-shared/access-evaluator";
import type {
  SolutionAction,
  SolutionContext,
  SolutionMcp,
  SolutionOperation,
} from "../solutions/mcp/types";

// A release can keep serving an exact earlier installation while a tenant
// reviews its upgrade. Only bundled code may declare these implementations.
// Each still receives its own versioned grants and normal access checks.
export function installedSolution(
  plugin: string,
  version: string,
  release: {
    default?: SolutionMcp;
    previousVersions?: readonly SolutionMcp[];
  },
): SolutionMcp | undefined {
  const current = release.default;
  if (!current || current.plugin !== plugin || !version) return;
  if (current.version === version) return current;
  const previous = release.previousVersions;
  if (!Array.isArray(previous)) return;
  const matches = previous.filter(
    (entry) => entry?.plugin === plugin && entry.version === version,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

// Wrangler and Vite turn this bounded import into a build-time module map.
// The public distribution has no private handlers. Only look up validated IDs.
export async function solutionMcp(plugin: string, version: string) {
  if (!/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/.test(plugin)) return;
  let module;
  try {
    module = await import(`../solutions/mcp/${plugin}.handler.js`);
  } catch {
    // Missing entries can throw synchronously in a bundled Worker.
    return;
  }
  return installedSolution(plugin, version, module);
}

/** Never hand a model a dispatcher. Bind one trusted write to the host's
 * fixed extension, action, tenant and OAuth principal. */
export function bindSolutionAction(
  context: SolutionContext,
  plugin: string,
  operation: Pick<SolutionOperation, "write" | "externalAction">,
  action?: SolutionAction,
): SolutionContext["executeAction"] {
  if (
    !operation.write ||
    !operation.externalAction ||
    !action ||
    plugin !== action.extensionId ||
    operation.externalAction !== action.actionId
  )
    return;
  return (runId, input) =>
    action.executor.execute(
      {
        tenantId: context.tenant,
        principalId: context.principal,
        extensionId: action.extensionId,
        actionId: action.actionId,
        connectionId: action.connectionId,
        runId,
      },
      input,
    );
}

export function bindSolutionTargets(
  context: SolutionContext,
  solution: SolutionMcp,
  availableOperations: ReadonlySet<string>,
  action?: SolutionAction,
): SolutionContext["availableTargets"] {
  if (
    !action?.executor.availableTargets ||
    action.extensionId !== solution.plugin ||
    !solution.operations.some(
      (op) =>
        op.write &&
        op.externalAction === action.actionId &&
        availableOperations.has(op.id),
    )
  )
    return;
  const available = action.executor.availableTargets.bind(action.executor);
  return () =>
    available({ tenantId: context.tenant, principalId: context.principal });
}

export function canDiscoverOperation(
  context: SolutionContext,
  operation: SolutionOperation,
) {
  if (operation.canAccess && !operation.canAccess(context)) return false;
  const { policy, manager } = context;
  if (manager) return true;
  if (!policy) return false;
  if (!operation.record) return true;
  const { collection, fields } = operation.record;
  const grants = policy.grants.filter(
    (g) => g.resource === "collection:" + collection && g.action === "read",
  );
  return (
    grants.length > 0 &&
    fields.every(
      (field) => field === "id" || grants.some((g) => g.fields.includes(field)),
    )
  );
}

export async function executeSolutionOperation(
  context: SolutionContext,
  operation: SolutionOperation,
  input: Record<string, unknown>,
) {
  const { db, tenant, policy, manager } = context;
  if (!manager && !policy) throw new Error("Access denied");
  if (operation.externalAction && (!operation.write || !context.executeAction))
    throw Object.assign(new Error("Action unavailable"), { status: 403 });
  if (!operation.record) return operation.execute(context, input);
  const { collection, fields } = operation.record;
  const id = input[operation.record.key ?? "recordId"];
  if (typeof id !== "string" || !id.trim() || id.length > 200)
    throw new Error("Invalid record");
  await assertLocalCollection(db, tenant, collection);
  const row = await getRecord(db, tenant, collection, id);
  if (policy && !manager) {
    const decision = decideRecord(
      policy,
      `collection:${collection}`,
      "read",
      accessRecord(row),
    );
    if (
      !decision.allowed ||
      !fields.every((f) => f === "id" || decision.fields.includes(f))
    )
      throw new Error("Access denied");
  }
  const record = Object.fromEntries(
    fields.filter((f) => Object.hasOwn(row, f)).map((f) => [f, row[f]]),
  );
  return operation.execute(context, input, record);
}
