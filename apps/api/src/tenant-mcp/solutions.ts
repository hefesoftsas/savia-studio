import { accessRecord } from "@savia/studio-server/access-authorization";
import {
  assertLocalCollection,
  getRecord,
} from "@savia/studio-server/services";
import { decideRecord } from "@savia/studio-shared/access-evaluator";
import type {
  SolutionContext,
  SolutionMcp,
  SolutionOperation,
} from "../solutions/mcp/types";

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
  const entry: SolutionMcp | undefined = module?.default;
  if (entry?.plugin === plugin && entry.version === version) return entry;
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
