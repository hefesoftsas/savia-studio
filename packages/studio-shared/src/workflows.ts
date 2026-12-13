import { z } from "zod";

const safePart = (part: string) =>
  !["__proto__", "constructor", "prototype"].includes(part);
const key = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,47}$/)
  .refine(safePart);
const workflowReferencePattern =
  /^(trigger|before|system|steps)(\.[a-zA-Z0-9_]+)+$/;
const scalarWorkflowValueSchema = z.union([
  z.string().max(4000),
  z.number().finite(),
  z.boolean(),
  z.null(),
  z
    .object({
      ref: z
        .string()
        .max(250)
        .regex(workflowReferencePattern)
        .refine((v) => v.split(".").every(safePart)),
    })
    .strict(),
]);
export type WorkflowValue =
  | z.infer<typeof scalarWorkflowValueSchema>
  | { concat: WorkflowValue[] }
  | { dateOffset: { value: WorkflowValue; days: number } };
function expressionSchema(depth: number): z.ZodType<WorkflowValue> {
  if (depth === 0) return scalarWorkflowValueSchema;
  return z.union([
    scalarWorkflowValueSchema,
    z
      .object({
        concat: z
          .array(expressionSchema(depth - 1))
          .min(1)
          .max(12),
      })
      .strict(),
    z
      .object({
        dateOffset: z
          .object({
            value: expressionSchema(depth - 1),
            days: z.number().int().min(-3660).max(3660),
          })
          .strict(),
      })
      .strict(),
  ]);
}
export const workflowValueSchema = expressionSchema(3);
const values = z
  .unknown()
  .refine(
    (v) => !v || typeof v !== "object" || Object.keys(v).every(safePart),
    "Reserved field name",
  )
  .pipe(z.record(key, workflowValueSchema))
  .refine((v) => Object.keys(v).length <= 50, "At most 50 fields per step");
const requestInputValues = z
  .record(z.string().trim().min(1).max(100), z.union([workflowValueSchema]))
  .refine((v) => Object.keys(v).length <= 50, "At most 50 request inputs")
  .refine((v) => Object.keys(v).every(safePart), "Reserved field name");
const workflowPositionSchema = z
  .object({
    x: z.number().finite().min(-100_000).max(100_000),
    y: z.number().finite().min(-100_000).max(100_000),
  })
  .strict();
const workflowPositionsSchema = z
  .record(key, workflowPositionSchema)
  .refine(
    (positions) => Object.keys(positions).length <= 50,
    "At most 50 node positions",
  );
const base = {
  id: key,
  label: z.string().trim().max(100).optional(),
  next: key.optional(),
};
export const workflowNodeSchema = z.discriminatedUnion("type", [
  z
    .object({
      ...base,
      type: z.literal("webhook"),
      destinationId: z.uuid(),
      destinationRevision: z.number().int().positive(),
      values,
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("savia_request"),
      flowId: z.string().regex(/^[a-z0-9-]{1,80}$/),
      versionId: z.string().trim().min(1).max(120),
      input: requestInputValues,
      liveConnector: z
        .object({
          id: z.string().regex(/^[a-z0-9-]{1,80}$/),
          revision: z.uuid(),
        })
        .strict()
        .optional(),
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("savia_request_sync"),
      flowId: z.string().regex(/^[a-z0-9-]{1,80}$/),
      versionId: z.string().trim().min(1).max(120),
      input: requestInputValues,
      collection: key,
      cursorInput: z.string().trim().min(1).max(100).refine(safePart),
      rowsPath: z
        .string()
        .trim()
        .min(1)
        .max(250)
        .regex(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/),
      cursorPath: z
        .string()
        .trim()
        .min(1)
        .max(250)
        .regex(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/),
      values: z
        .record(
          key,
          z
            .string()
            .trim()
            .min(1)
            .max(250)
            .regex(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/),
        )
        .refine(
          (items) =>
            Object.keys(items).length > 0 && Object.keys(items).length <= 50,
          "Map between 1 and 50 source fields",
        ),
      matchField: key,
      conflictPolicy: z.enum(["skip", "update"]).default("skip"),
      liveConnector: z
        .object({
          id: z.string().regex(/^[a-z0-9-]{1,80}$/),
          revision: z.uuid(),
        })
        .strict()
        .optional(),
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("condition"),
      left: workflowValueSchema,
      operator: z.enum([
        "eq",
        "neq",
        "gt",
        "gte",
        "lt",
        "lte",
        "contains",
        "date_after",
        "empty",
      ]),
      right: workflowValueSchema,
      otherwise: key.optional(),
    })
    .strict(),
  z.object({ ...base, type: z.literal("transform"), values }).strict(),
  z
    .object({
      ...base,
      type: z.literal("query"),
      collection: key,
      field: key,
      value: workflowValueSchema,
      limit: z.number().int().min(1).max(100).default(20),
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("create"),
      collection: key,
      values,
      matchField: key.optional(),
      conflictPolicy: z.enum(["skip", "update"]).optional(),
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("update"),
      collection: key,
      recordId: workflowValueSchema,
      expectedVersion: workflowValueSchema.optional(),
      values,
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("task"),
      title: workflowValueSchema,
      assignee: workflowValueSchema,
      dueDays: z.number().int().min(0).max(365).default(1),
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("notification"),
      title: workflowValueSchema,
      assignee: workflowValueSchema,
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("delay"),
      seconds: z.number().int().min(1).max(31_536_000).optional(),
      until: workflowValueSchema.optional(),
    })
    .strict()
    .refine(
      (node) => (node.seconds === undefined) !== (node.until === undefined),
      "Choose seconds or an absolute date",
    ),
]);
export type WorkflowNode = z.infer<typeof workflowNodeSchema>;
export const workflowTriggerConditionSchema = z
  .object({
    field: key,
    operator: z.enum([
      "eq",
      "neq",
      "gt",
      "gte",
      "lt",
      "lte",
      "contains",
      "empty",
      "not_empty",
    ]),
    value: z.union([
      z.string().max(4000),
      z.number().finite(),
      z.boolean(),
      z.null(),
    ]),
  })
  .strict()
  .superRefine((condition, ctx) => {
    if (
      ["gt", "gte", "lt", "lte"].includes(condition.operator) &&
      typeof condition.value !== "number"
    )
      ctx.addIssue({
        code: "custom",
        path: ["value"],
        message: "Numeric comparisons require a number",
      });
    if (
      condition.operator === "contains" &&
      typeof condition.value !== "string"
    )
      ctx.addIssue({
        code: "custom",
        path: ["value"],
        message: "Contains requires text",
      });
  });
export type WorkflowTriggerCondition = z.infer<
  typeof workflowTriggerConditionSchema
>;
const collectionTrigger = {
  collection: key,
  conditions: z.array(workflowTriggerConditionSchema).max(20).optional(),
  conditionMode: z.enum(["all", "any"]).optional(),
};
const workflowScheduleStart = z.iso.datetime();
const trigger = z.discriminatedUnion("type", [
  z.object({ type: z.literal("webhook") }).strict(),
  z.object({ type: z.literal("created"), ...collectionTrigger }).strict(),
  z.object({ type: z.literal("deleted"), ...collectionTrigger }).strict(),
  z
    .object({
      type: z.literal("created_or_updated"),
      ...collectionTrigger,
      changedFields: z.array(key).max(50).default([]),
    })
    .strict(),
  z
    .object({
      type: z.literal("updated"),
      ...collectionTrigger,
      changedFields: z.array(key).max(50).default([]),
    })
    .strict(),
  z.object({ type: z.literal("manual"), collection: key.optional() }).strict(),
  z
    .object({
      type: z.literal("schedule"),
      intervalMinutes: z.number().int().min(1).max(525600),
      startAt: workflowScheduleStart,
    })
    .strict(),
]);

export function workflowScheduleStartFromInput(value: string): string {
  const iso = `${value}${value.length === 16 ? ":00" : ""}Z`;
  return workflowScheduleStart.safeParse(iso).success
    ? new Date(iso).toISOString()
    : "";
}

function references(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  if ("ref" in value && typeof value.ref === "string") return [value.ref];
  return Object.values(value).flatMap(references);
}
export const workflowDefinitionSchema = z
  .object({
    trigger,
    nodes: z.array(workflowNodeSchema).min(1).max(50),
    positions: workflowPositionsSchema.optional(),
  })
  .strict()
  .superRefine((definition, ctx) => {
    if (!definition.nodes.length) return;
    if (
      definition.trigger.type !== "schedule" &&
      definition.nodes.some((node) => node.type === "savia_request_sync")
    )
      ctx.addIssue({
        code: "custom",
        path: ["nodes"],
        message: "Paged Savia Request sync requires a scheduled workflow",
      });
    const nodes = new Map(definition.nodes.map((node) => [node.id, node]));
    for (const id of Object.keys(definition.positions ?? {}))
      if (!nodes.has(id))
        ctx.addIssue({
          code: "custom",
          path: ["positions", id],
          message: "Position references an unknown node",
        });
    const issue = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    if (nodes.size !== definition.nodes.length)
      return issue("Step identifiers must be unique");
    const visiting = new Set<string>(),
      visited = new Set<string>();
    const predecessors = new Map<string, string[]>();
    const order: string[] = [];
    function visit(id: string) {
      if (visiting.has(id)) {
        issue("Workflow cycles are not supported");
        return;
      }
      if (visited.has(id)) return;
      const node = nodes.get(id);
      if (!node) {
        issue(`Missing step: ${id}`);
        return;
      }
      visiting.add(id);
      for (const next of [
        node.next,
        node.type === "condition" ? node.otherwise : undefined,
      ]) {
        if (!next) continue;
        predecessors.set(next, [...(predecessors.get(next) ?? []), id]);
        visit(next);
      }
      visiting.delete(id);
      visited.add(id);
      order.unshift(id);
    }
    visit(definition.nodes[0].id);
    if (visited.size !== nodes.size)
      issue("Every step must be reachable from the first step");
    const dominators = new Map<string, Set<string>>();
    for (const id of order) {
      const parents = (predecessors.get(id) ?? []).map(
        (parent) => new Set([parent, ...(dominators.get(parent) ?? [])]),
      );
      const available = new Set(parents[0] ?? []);
      for (const candidate of available)
        if (!parents.every((p) => p.has(candidate)))
          available.delete(candidate);
      dominators.set(id, available);
      const node = nodes.get(id);
      const inputs =
        node?.type === "condition" && node.operator === "empty"
          ? node.left
          : node;
      for (const ref of references(inputs)) {
        if (ref.startsWith("steps.") && !available.has(ref.split(".")[1]))
          issue(
            `Step ${id} references a result unavailable on every incoming path: ${ref}`,
          );
      }
    }
    if (JSON.stringify(definition).length > 64_000)
      issue("Workflow definition is too large");
  });
export type WorkflowDefinition = z.infer<typeof workflowDefinitionSchema>;
export type WorkflowTriggerSummary = {
  type: WorkflowDefinition["trigger"]["type"];
  collection?: string;
};
export const workflowDraftSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    definition: workflowDefinitionSchema,
  })
  .strict();
export type WorkflowContext = {
  trigger: Record<string, unknown>;
  before: Record<string, unknown>;
  steps: Record<string, unknown>;
  system: Record<string, unknown>;
};
function resolveWorkflowReference(
  ref: string,
  context: WorkflowContext,
  allowMissingField = false,
): unknown {
  const parts = ref.split(".");
  let result: unknown = context;
  for (const [index, part] of parts.entries()) {
    if (safePart(part) && result !== null && typeof result === "object") {
      if (Object.hasOwn(result, part)) {
        result = (result as Record<string, unknown>)[part];
        continue;
      }
      if (
        allowMissingField &&
        index === parts.length - 1 &&
        index > (parts[0] === "steps" ? 1 : 0) &&
        workflowReferencePattern.test(ref)
      )
        return null;
    }
    throw new Error(`Variable unavailable: ${ref}`);
  }
  return result;
}

export function resolveWorkflowValue(
  value: WorkflowValue,
  context: WorkflowContext,
): unknown {
  if (!value || typeof value !== "object") return value;
  if ("concat" in value) {
    const parts = value.concat.map((part) =>
      resolveWorkflowValue(part, context),
    );
    if (
      parts.some((part) => typeof part !== "string" && typeof part !== "number")
    )
      throw new Error("Concatenation requires text or numbers");
    const result = parts.join("");
    if (result.length > 4000)
      throw new Error("Expression exceeds 4000 characters");
    return result;
  }
  if ("dateOffset" in value) {
    const raw = resolveWorkflowValue(value.dateOffset.value, context);
    if (
      typeof raw !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(raw) ||
      !Number.isFinite(Date.parse(raw)) ||
      new Date(raw).toISOString().slice(0, 10) !== raw
    )
      throw new Error("Date offset requires a valid calendar date");
    return new Date(Date.parse(raw) + value.dateOffset.days * 86400000)
      .toISOString()
      .slice(0, 10);
  }
  return resolveWorkflowReference(value.ref, context);
}

export function jsonWithSortedKeys(value: unknown) {
  return JSON.stringify(value, (_key, nested: unknown) => {
    if (!nested || typeof nested !== "object" || Array.isArray(nested)) {
      return nested;
    }
    const record = nested as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, record[key]]),
    );
  });
}

export function evaluateWorkflowCondition(
  node: Extract<WorkflowNode, { type: "condition" }>,
  context: WorkflowContext,
) {
  const left =
    node.operator === "empty" &&
    node.left !== null &&
    typeof node.left === "object" &&
    "ref" in node.left
      ? resolveWorkflowReference(node.left.ref, context, true)
      : resolveWorkflowValue(node.left, context);
  if (node.operator === "empty") {
    return (
      left === null || left === "" || (Array.isArray(left) && !left.length)
    );
  }
  const right = resolveWorkflowValue(node.right, context);
  switch (node.operator) {
    case "eq":
      return jsonWithSortedKeys(left) === jsonWithSortedKeys(right);
    case "neq":
      return jsonWithSortedKeys(left) !== jsonWithSortedKeys(right);
    case "date_after": {
      const date = (v: unknown) =>
        typeof v === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(v) &&
        !Number.isNaN(Date.parse(v)) &&
        new Date(v).toISOString().slice(0, 10) === v
          ? Date.parse(v)
          : null;
      const a = date(left),
        b = date(right);
      return a !== null && b !== null && a > b;
    }
    case "contains":
      return (
        typeof left === "string" &&
        typeof right === "string" &&
        left.includes(right)
      );
    default:
      if (typeof left !== "number" || typeof right !== "number")
        throw new Error("Numeric comparisons require two numbers");
      return node.operator === "gt"
        ? left > right
        : node.operator === "gte"
          ? left >= right
          : node.operator === "lt"
            ? left < right
            : left <= right;
  }
}

export function workflowResumeAt(
  node: Extract<WorkflowNode, { type: "delay" }>,
  context: WorkflowContext,
  now: number,
): number {
  if (node.seconds !== undefined) return now + node.seconds * 1000;
  const raw = resolveWorkflowValue(node.until!, context);
  if (
    typeof raw !== "string" ||
    !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)?$/.test(raw) ||
    !Number.isFinite(Date.parse(raw)) ||
    new Date(raw).toISOString().slice(0, 10) !== raw.slice(0, 10)
  )
    throw new Error("Delay requires an ISO UTC date");
  return Math.max(now, Date.parse(raw));
}
