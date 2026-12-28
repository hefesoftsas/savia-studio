import { Validator, type Schema } from "@cfworker/json-schema";
import type { SaviaAgentInputIssue } from "@savia/release-catalog/agent-tools";
import {
  pluginMcpInputValidator,
  type StoreMcpInputSchema,
} from "@savia/studio-shared/plugin-mcp";
import type { Tool } from "./catalog";
import { recordId, type Json, type Schema as InputObject } from "./tool-input";

type Preparation =
  | { ok: true; path: string }
  | { ok: false; message: string; issues: SaviaAgentInputIssue[] };

/** A validator error can contain submitted keys, values and arbitrary prose.
 * Return only references to actual keywords in the published schema. */
function schemaIssues(
  schema: InputObject,
  errors: { keyword: string; keywordLocation: string }[],
): SaviaAgentInputIssue[] {
  const issues: SaviaAgentInputIssue[] = [];
  for (const { keyword, keywordLocation } of errors) {
    if (
      keywordLocation.length > 512 ||
      !keywordLocation.endsWith("/" + keyword) ||
      !/^#(?:\/[A-Za-z0-9_.-]{1,100})+$/.test(keywordLocation) ||
      !/^[A-Za-z]{1,64}$/.test(keyword)
    )
      continue;
    let node: unknown = schema;
    for (const key of keywordLocation.slice(2).split("/")) {
      if (!node || typeof node !== "object" || !Object.hasOwn(node, key)) {
        node = undefined;
        break;
      }
      node = (node as Json)[key];
    }
    if (
      node !== undefined &&
      !issues.some((issue) => issue.schemaPath === keywordLocation)
    )
      issues.push({ schemaPath: keywordLocation, rule: keyword });
  }
  const details = issues.filter(
    ({ rule }) => !["properties", "items"].includes(rule),
  );
  return details.length
    ? details.slice(0, 8)
    : [{ schemaPath: "#", rule: "inputSchema" }];
}

/** Exact same non-executing checks for a proposed and a submitted operation.
 * No route handler, plugin callback, external connection or approval runs here. */
export function prepareOperation(tool: Tool, args: Json): Preparation {
  if (
    tool.wrap === "plugin" &&
    !tool.inputSchema.additionalProperties &&
    !pluginMcpInputValidator(
      tool.inputSchema as StoreMcpInputSchema,
      tool.clientDraft ? 12000 : Math.min(tool.maxStringLength ?? 1000, 12000),
    ).safeParse(args).success
  )
    return {
      ok: false,
      message: "Invalid plugin arguments.",
      issues: [{ schemaPath: "#", rule: "pluginInput" }],
    };
  const validation = new Validator(
    tool.inputSchema as Schema,
    "2020-12",
  ).validate(args);
  if (!validation.valid)
    return {
      ok: false,
      message: "Invalid tool arguments. Check the input schema.",
      issues: schemaIssues(tool.inputSchema, validation.errors),
    };
  if (tool.execute || !tool.path.includes("{"))
    return { ok: true, path: tool.path };

  const values = args.path as Json | undefined;
  const params = tool.inputSchema.properties.path as InputObject | undefined;
  const invalid: Preparation = {
    ok: false,
    message: "Invalid resource identifier.",
    issues: [{ schemaPath: "#/properties/path", rule: "resourceIdentifier" }],
  };
  let path: string;
  try {
    path = tool.path.replace(/\{(\w+)\}/g, (_, key) => {
      const value = values?.[key];
      if (
        typeof value !== "string" ||
        (params?.properties[key] !== recordId &&
          !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(value))
      )
        throw new Error("Invalid path value");
      return encodeURIComponent(value);
    });
  } catch {
    return invalid;
  }
  // A parameter must never redirect one grant into a sibling static route.
  if (
    /^\/v1\/(?:pages|office-documents)\/(?:members|search|export|import|capture|source)(?:\/|$)/.test(
      path,
    ) ||
    /^\/v1\/studio\/\d+\/api\/records\/[^/]+\/(summary|bulk)$/.test(path) ||
    path.endsWith("/workflow-executions/request-health")
  )
    return invalid;
  return { ok: true, path };
}
