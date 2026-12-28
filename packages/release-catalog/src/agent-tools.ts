import { z } from "zod";

/** The browser and the general MCP server use the same operation contract.
 * The workspace returned by discovery is a precondition, never a selector. */
export const agentTenantId = z.number().int().nonnegative();
/** Source-backed records can use human-readable keys. Keep each key in a
 * single path segment and reject traversal, encoded separators and controls. */
export const agentRecordId = z
  .string()
  .min(1)
  .max(200)
  .regex(/^(?!\.{1,2}$)(?!.*%[0-9a-fA-F]{2})[^/\\\x00-\x1f\x7f]+$/);
const name = z
  .string()
  .max(128)
  .regex(/^savia_[a-z0-9_]+$/);
const collection = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/);
const args = z.record(z.string(), z.unknown());

/** Stable Admin menu IDs with a corresponding set of workspace operations. */
export const agentOperationScreen = z.enum([
  "access-control",
  "account",
  "assistant-configuration",
  "bookings",
  "companion-recordings",
  "dashboard",
  "domain-history",
  "domain-operations",
  "domain-packages",
  "domain-sources",
  "integrations",
  "my-day",
  "office-suite",
  "page-administrator",
  "pages",
  "plugin-studio",
  "provider-credentials",
  "savia-flows",
  "service-credentials",
  "studio",
  "tenant-branding",
  "tenants",
  "users",
  "virtual-employees",
]);
export type SaviaAgentScreen = z.infer<typeof agentOperationScreen>;

export const agentScreenQuery = z.strictObject({
  q: z.string().max(160).optional(),
  offset: z.number().int().nonnegative().default(0),
  limit: z.number().int().min(1).max(100).default(30),
});
const plugin = z.string().min(1).max(100);
export const agentScreenSummary = z.object({
  id: z.string(),
  operationFilter: z.union([
    z.strictObject({ screen: agentOperationScreen }),
    z.strictObject({ plugin }),
    z.strictObject({ collection }),
  ]),
  reads: z.number().int().nonnegative(),
  writes: z.number().int().nonnegative(),
});
export const agentScreenPage = z.object({
  tenantId: agentTenantId,
  total: z.number().int().nonnegative(),
  nextOffset: z.number().int().nonnegative().nullable(),
  screens: z.array(agentScreenSummary),
});
export type SaviaAgentScreenQuery = z.input<typeof agentScreenQuery>;
export type SaviaAgentScreenSummary = z.infer<typeof agentScreenSummary>;
export type SaviaAgentScreenPage = z.infer<typeof agentScreenPage>;

export const agentOperationQuery = z.strictObject({
  q: z.string().max(160).optional(),
  plugin: plugin.optional(),
  collection: collection.optional(),
  screen: agentOperationScreen.optional(),
  effect: z.enum(["read", "write"]).optional(),
  name: name.optional(),
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().min(1).max(25).optional(),
});
export const agentOperationBody = z.strictObject({
  name,
  arguments: args.describe("Arguments matching the discovered inputSchema"),
});
export const agentOperationInput = z.strictObject({
  tenantId: agentTenantId.describe(
    "Workspace ID returned by savia_find_operations",
  ),
  ...agentOperationBody.shape,
});
export const agentOperation = z.object({
  name,
  description: z.string(),
  group: z.string(),
  plugin: z.string().optional(),
  collection: collection.optional(),
  screen: agentOperationScreen.optional(),
  write: z.boolean(),
  inputSchema: args,
});
const agentInputIssue = z.object({
  schemaPath: z.string().min(1).max(512),
  rule: z.string().min(1).max(64),
});
export type SaviaAgentInputIssue = z.infer<typeof agentInputIssue>;
export const agentValidationResult = z
  .object({
    tenantId: agentTenantId,
    operation: agentOperation,
    valid: z.boolean(),
    issues: z.array(agentInputIssue).max(8),
  })
  .refine((result) => result.valid === (result.issues.length === 0));
export type SaviaAgentValidationResult = z.infer<typeof agentValidationResult>;
export const agentOperationPage = z.object({
  tenantId: agentTenantId,
  total: z.number().int().nonnegative(),
  nextOffset: z.number().int().nonnegative().nullable(),
  operations: z.array(agentOperation),
});

export type SaviaAgentOperation = z.infer<typeof agentOperation>;
export type SaviaAgentOperationQuery = z.infer<typeof agentOperationQuery>;
export type SaviaAgentOperationPage = z.infer<typeof agentOperationPage>;

export function agentOperationsPath(
  tenantId: number,
  query: SaviaAgentOperationQuery = {},
) {
  return `/v1/tenants/${agentTenantId.parse(tenantId)}/agent-tools${search(agentOperationQuery.parse(query))}`;
}

export function agentScreensPath(
  tenantId: number,
  query: SaviaAgentScreenQuery,
) {
  return (
    agentOperationsPath(tenantId) +
    "/screens" +
    search(agentScreenQuery.parse(query))
  );
}

function search(query: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  return params.size ? `?${params}` : "";
}
