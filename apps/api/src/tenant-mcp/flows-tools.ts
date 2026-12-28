import { z } from "@hono/zod-openapi";
import type { Tool } from "./catalog";
import { object, type Schema } from "./tool-input";
import { toolName } from "./tool-name";

// The optional Flows service and the native Studio workflow API have
// independent identifiers and permissions. Never accept a service path,
// workspace, privileged header or development-mode switch from the caller.
const id = {
  type: "string",
  format: "uuid",
  pattern:
    "^[A-Fa-f0-9]{8}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{12}$",
};
const workflow = object({ workflowId: id }, ["workflowId"]);
const day = { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" };
const timestamps = z.union([z.number(), z.string()]).nullish();
const execution = z.object({
  id: z.string(),
  workflowId: z.string(),
  status: z.string(),
});
const history = z.object({
  executions: z.array(
    execution.extend({
      workflowName: z.string().nullish(),
      startedAt: timestamps,
      endedAt: timestamps,
      usage: z.number().optional(),
    }),
  ),
});
const workflows = z.object({
  workflows: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      description: z.string().nullish(),
      trigger: z.string(),
      runtime: z.string().optional(),
      enabled: z.boolean().optional(),
      createdAt: timestamps,
      updatedAt: timestamps,
    }),
  ),
});

export function flowsTools(tenantId: number, manager: boolean) {
  const tenant = "tenant:" + tenantId;
  const result: Tool[] = [];
  function add(
    method: "GET" | "POST" | "PATCH",
    route: string,
    action: string,
    description: string,
    inputSchema: Schema,
    output?: z.ZodType,
  ) {
    const path = "/v1/savia-flows/" + tenant + route;
    const key = method + " " + path;
    result.push({
      id: key,
      name: toolName("flows_" + action, key),
      description,
      group: "Savia Flows",
      method,
      path,
      write: method !== "GET",
      fixedQuery: { tenant },
      inputSchema,
      ...(output ? { project: (data: unknown) => output.parse(data) } : {}),
    });
  }
  add(
    "GET",
    "/dashboard",
    "dashboard",
    "Read Savia Flows dashboard statistics for this workspace.",
    object(),
  );
  add(
    "GET",
    "/workflows",
    "list",
    "List Savia Flows workflows, IDs, trigger types and enabled status.",
    object(),
    workflows,
  );
  add(
    "GET",
    "/executions",
    "executions",
    "List recent Savia Flows execution statuses without inputs, outputs or error traces.",
    object({
      query: object({
        workflowId: id,
        status: {
          type: "string",
          enum: [
            "idle",
            "submitted",
            "executing",
            "completed",
            "error",
            "cancelled",
            "paused",
            "exhausted",
          ],
        },
        startDate: day,
        endDate: day,
        limit: { type: "integer", minimum: 1, maximum: 100 },
        offset: { type: "integer", minimum: 0, maximum: 10000 },
      }),
    }),
    history,
  );
  // Even when the upstream route permits a GET, execution is a change.
  add(
    "POST",
    "/workflows/{workflowId}/execute",
    "run",
    "Run an enabled Savia Flows workflow with an optional JSON payload. This may trigger external actions and consume credits. Review the workflow and input first.",
    object(
      { path: workflow, body: { type: "object", additionalProperties: true } },
      ["path"],
    ),
    execution,
  );
  if (manager) {
    add(
      "PATCH",
      "/workflows/{workflowId}/enabled",
      "set_enabled",
      "Enable or disable a Savia Flows workflow and its configured triggers.",
      object(
        {
          path: workflow,
          body: object({ enabled: { type: "boolean" } }, ["enabled"]),
        },
        ["path", "body"],
      ),
    );
    add(
      "POST",
      "/workflows/{workflowId}/executions/{executionId}/cancel",
      "cancel",
      "Cancel a running Savia Flows execution. Completed steps cannot be undone.",
      object(
        {
          path: object({ workflowId: id, executionId: id }, [
            "workflowId",
            "executionId",
          ]),
        },
        ["path"],
      ),
    );
  }
  return result;
}
